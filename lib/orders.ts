import "server-only";

import { captureServer } from "./analytics-server";
import { notifyDisputeOpened, notifyOrderPlaced, notifyOrderTransition } from "./notify/orders";
import { ORDER_FLOW, STATUS_LABEL } from "./order-status";
import { priceCart, type CartLineInput, type PricedCart } from "./pricing";
import {
  bumpOfferStat,
  claimOfferUse,
  getOffer,
  getOfferStats,
  getOrder,
  getProducts,
  getSettings,
  listOrders,
  logAudit,
  nextOrderId,
  releaseStock,
  reserveStock,
  saveOrder,
  withLock,
} from "./store";
import { getLegal } from "./legal-store";
import type { DeliveryMethod, DisputeReason, Order, OrderDispute, OrderRefund, OrderShipment, OrderStatus, PaymentMethod } from "./types";

// Order lifecycle. All stock movement for orders goes through this module:
//   placeOrder      reserves stock atomically (sold-out items can't be bought twice)
//   transitionOrder restores stock exactly once when an order is cancelled/refunded
//   sweepExpiredOrders cancels unpaid orders whose reservation window has passed

export { ORDER_FLOW, STATUS_LABEL };

const RESTOCK_ON: OrderStatus[] = ["cancelled", "refunded"];

export type PlaceOrderInput = {
  items: CartLineInput[];
  /** Signed-in customer placing the order (from getCustomer(), never from the client). */
  customerId?: string;
  /**
   * PostHog distinct id from the browser, so server-side order events join the visitor's journey.
   * Only present when the visitor consented to analytics; without it no events are sent.
   */
  analyticsId?: string;
  offerCode?: string;
  customer: Order["customer"];
  delivery: DeliveryMethod;
  pickupHub?: string;
  paymentMethod: PaymentMethod;
  customerNote?: string;
};

export type PlaceOrderResult =
  | { ok: true; order: Order }
  | { ok: false; error: string; cart?: PricedCart; soldOutId?: string };

/** Price the cart against live data, reserve stock and create the order. */
export async function placeOrder(input: PlaceOrderInput): Promise<PlaceOrderResult> {
  if (!input.items.length) return { ok: false, error: "Your cart is empty." };
  if (input.items.length > 50) return { ok: false, error: "Too many items in one order." };

  // Opportunistically free stock held by abandoned orders before checking availability.
  await sweepExpiredOrders().catch(() => undefined);

  const [products, settings] = await Promise.all([getProducts(input.items.map((i) => i.productId)), getSettings()]);
  const offer = input.offerCode ? await getOffer(input.offerCode) : null;
  const stats = offer ? await getOfferStats(offer.code) : undefined;
  const nowMs = Date.now();

  const cart = priceCart({
    items: input.items,
    products,
    offer: offer ?? undefined,
    offerOrders: stats?.orders,
    offerCodeSupplied: !!input.offerCode,
    settings,
    delivery: input.delivery,
    state: input.customer.state,
    now: nowMs,
  });

  if (!cart.ok) {
    const bad = cart.lines.find((l) => l.problem);
    const name = bad?.product.name ?? "An item";
    const msg =
      bad?.problem === "sold-out" || bad?.problem === "missing" || bad?.problem === "inactive"
        ? `${name} has just sold out.`
        : bad?.problem === "insufficient"
          ? `Only ${bad.available} of ${name} left.`
          : "Some items in your cart are no longer available.";
    return { ok: false, error: msg, cart, soldOutId: bad?.product.id };
  }

  // Take the offer use before the stock, atomically, so a limited offer can't be oversold.
  const offerCode = cart.offer?.code;
  if (offerCode && !(await claimOfferUse(offerCode, cart.offer?.usageLimit))) {
    return { ok: false, error: "This offer has just been fully used. Remove the code to continue at the normal price.", cart };
  }
  const releaseOffer = () => (offerCode ? bumpOfferStat(offerCode, "orders", -1).catch(() => undefined) : undefined);

  const reservation = await reserveStock(cart.lines.map((l) => ({ productId: l.product.id, qty: l.qty })));
  if (!reservation.ok) {
    await releaseOffer();
    const name = products.get(reservation.id)?.name ?? "An item";
    return {
      ok: false,
      error: reservation.available > 0 ? `Only ${reservation.available} of ${name} left.` : `${name} has just sold out.`,
      cart,
      soldOutId: reservation.id,
    };
  }

  const createdAt = new Date(nowMs).toISOString();
  const order: Order = {
    id: await nextOrderId(),
    customerId: input.customerId,
    analyticsId: input.analyticsId?.slice(0, 200) || undefined,
    token: crypto.randomUUID().replace(/-/g, ""),
    createdAt,
    updatedAt: createdAt,
    status: "pending",
    lines: cart.lines.map((l) => ({
      productId: l.product.id,
      name: l.product.name,
      spec: l.product.spec,
      photo: l.product.photo,
      imageUrl: l.product.imageUrl,
      art: l.product.art,
      tint: l.product.tint,
      qty: l.qty,
      unitPrice: l.unitPrice,
      finalUnitPrice: l.finalUnitPrice,
    })),
    subtotal: cart.subtotal,
    discount: cart.discount,
    deliveryFee: cart.deliveryFee,
    total: cart.total,
    offerCode: cart.offer?.code,
    customer: input.customer,
    delivery: input.delivery,
    pickupHub: input.delivery === "pickup" ? input.pickupHub : undefined,
    payment: { method: input.paymentMethod },
    customerNote: input.customerNote,
    reservedUntil: new Date(nowMs + settings.reservationMinutes * 60_000).toISOString(),
    history: [{ at: createdAt, status: "pending", by: "customer", note: "Order placed, stock reserved" }],
  };

  try {
    await saveOrder(order);
  } catch (e) {
    // Never strand reserved stock (or an offer use) if the order can't be written.
    await releaseStock(order.lines);
    await releaseOffer();
    throw e;
  }

  if (order.offerCode) await bumpOfferStat(order.offerCode, "revenue", order.total).catch(() => undefined);

  captureServer("order_placed", order.analyticsId, {
    order_id: order.id,
    revenue: order.total,
    subtotal: order.subtotal,
    discount: order.discount,
    delivery_fee: order.deliveryFee,
    currency: "NGN",
    items: order.lines.reduce((n, l) => n + l.qty, 0),
    product_ids: order.lines.map((l) => l.productId),
    offer_code: order.offerCode,
    payment_method: order.payment.method,
    delivery: order.delivery,
    state: order.customer.state,
    signed_in: !!order.customerId,
  });

  // Confirmation + store alert, sent after the response (never blocks or fails the order).
  notifyOrderPlaced(order);

  return { ok: true, order };
}

/**
 * Move an order to a new status, restoring stock exactly once on cancel/refund.
 * Throws if the transition isn't allowed.
 */
export async function transitionOrder(
  id: string,
  next: OrderStatus,
  by: string,
  opts: TransitionOpts = {},
): Promise<Order> {
  return withLock(`order:${id.toUpperCase()}`, () => transitionLocked(id, next, by, opts));
}

type TransitionOpts = {
  note?: string;
  paymentReference?: string;
  force?: boolean;
  /** Courier details, saved when moving to "shipped". */
  shipment?: OrderShipment;
  /** How the money went back, saved when moving to "refunded". */
  refund?: OrderRefund;
  /** Extra fields to save with the transition (buyer confirmation, dispute outcome). */
  patch?: Partial<Pick<Order, "confirmedAt" | "dispute">>;
};

async function transitionLocked(id: string, next: OrderStatus, by: string, opts: TransitionOpts): Promise<Order> {
  const order = await getOrder(id);
  if (!order) throw new Error(`Order ${id} not found`);
  if (order.status === next) return order;
  if (!opts.force && !ORDER_FLOW[order.status].includes(next)) {
    throw new Error(`Can't move an order from "${STATUS_LABEL[order.status]}" to "${STATUS_LABEL[next]}".`);
  }

  const at = new Date().toISOString();
  const updated: Order = {
    ...order,
    ...opts.patch,
    status: next,
    history: [...order.history, { at, status: next, by, note: opts.note }],
  };
  if (next === "shipped" && opts.shipment) updated.shipment = opts.shipment;
  if (next === "refunded" && opts.refund) updated.refund = opts.refund;

  if (next === "paid") {
    updated.payment = { ...order.payment, paidAt: at, reference: opts.paymentReference ?? order.payment.reference };
    updated.reservedUntil = undefined;
  }

  if (RESTOCK_ON.includes(next) && !order.restocked) {
    updated.restocked = true;
    await saveOrder(updated); // mark first, so a crash can't cause a double restock
    await releaseStock(order.lines);
    if (order.offerCode) {
      await Promise.all([
        bumpOfferStat(order.offerCode, "orders", -1),
        bumpOfferStat(order.offerCode, "revenue", -order.total),
        order.payment.paidAt ? bumpOfferStat(order.offerCode, "paid", -1) : undefined,
      ]).catch(() => undefined);
    }
    await logAudit({ by, action: `order.${next}`, target: order.id, detail: "Stock restored" }).catch(() => undefined);
    captureServer(next === "cancelled" ? "order_cancelled" : "order_refunded", order.analyticsId, { order_id: order.id, revenue: -order.total, currency: "NGN", by });
    notifyOrderTransition(updated, order.status);
    return updated;
  }

  const saved = await saveOrder(updated);
  if (next === "paid" && order.offerCode && !order.payment.paidAt) await bumpOfferStat(order.offerCode, "paid", 1).catch(() => undefined);
  await logAudit({ by, action: `order.${next}`, target: order.id, detail: opts.note }).catch(() => undefined);
  if (next === "paid" || next === "completed") {
    captureServer(next === "paid" ? "order_paid" : "order_completed", order.analyticsId, { order_id: order.id, revenue: order.total, currency: "NGN", payment_method: order.payment.method });
  }
  // Only reached on a real status change (the no-op case returned above), so each transition notifies once.
  notifyOrderTransition(saved, order.status);
  return saved;
}

export async function addOrderNote(id: string, by: string, note: string) {
  return withLock(`order:${id.toUpperCase()}`, async () => {
    const order = await getOrder(id);
    if (!order) throw new Error(`Order ${id} not found`);
    return saveOrder({ ...order, history: [...order.history, { at: new Date().toISOString(), status: "note", by, note }] });
  });
}

/** Cancel unpaid orders past their reservation window and restock them. Returns how many. */
export async function sweepExpiredOrders(): Promise<number> {
  const nowMs = Date.now();
  const expired = (await listOrders()).filter((o) => o.status === "pending" && o.reservedUntil && Date.parse(o.reservedUntil) < nowMs);
  for (const o of expired) {
    await transitionOrder(o.id, "cancelled", "system", { note: "Payment window expired; stock released" }).catch(() => undefined);
  }
  return expired.length;
}

/** Look up an order for a customer-facing page. Requires the secret token. */
export async function getOrderForCustomer(id: string, token: string) {
  const order = await getOrder(id);
  if (!order || !token || order.token !== token) return null;
  return order;
}

/** Order lookup by id + phone (for /track), comparing the last 10 digits of the phone. */
export async function findOrderByPhone(id: string, phone: string) {
  const order = await getOrder(id);
  const last10 = (s: string) => s.replace(/\D/g, "").slice(-10);
  if (!order || last10(order.customer.phone) !== last10(phone) || last10(phone).length < 10) return null;
  return order;
}

// ------------------------------------------------------------ Buyer protection
//
// Escrow: once an order is delivered the buyer has the return window (Privacy & legal →
// return days) to confirm it arrived as described or report a problem. Confirming, or
// letting the window pass without a report, completes the order and releases escrow.
// An open dispute holds the order until staff resolve it.

export const DISPUTE_REASONS: Record<DisputeReason, string> = {
  "not-received": "I haven't received it",
  "not-as-described": "Not as described or graded",
  damaged: "Arrived damaged or faulty",
  "wrong-item": "Wrong item",
  other: "Something else",
};

const DAY = 86_400_000;

/** When the order was delivered (or collected), from its history. */
export function deliveredAt(order: Pick<Order, "history">): string | undefined {
  return [...order.history].reverse().find((h) => h.status === "delivered")?.at;
}

/** Whether the buyer can still confirm or report a problem, and until when. */
export function buyerWindow(order: Pick<Order, "status" | "history" | "dispute">, returnDays: number, now = Date.now()) {
  if (order.dispute) return { canConfirm: false, canReport: false, until: undefined };
  if (order.status === "shipped") return { canConfirm: true, canReport: true, until: undefined };
  if (order.status !== "delivered") return { canConfirm: false, canReport: false, until: undefined };
  const from = deliveredAt(order);
  const until = from ? new Date(Date.parse(from) + returnDays * DAY).toISOString() : undefined;
  const open = !until || Date.parse(until) > now;
  return { canConfirm: true, canReport: open, until };
}

type BuyerResult = { ok: true; order: Order } | { ok: false; error: string };

/** The buyer confirms the item arrived as described: the order completes and escrow is released. */
export async function confirmReceipt(id: string, token: string): Promise<BuyerResult> {
  const { returnDays } = await getLegal();
  return withLock(`order:${id.toUpperCase()}`, async (): Promise<BuyerResult> => {
    const order = await getOrder(id);
    if (!order || !token || order.token !== token) return { ok: false, error: "Order not found." };
    if (order.status === "completed") return { ok: true, order };
    if (!buyerWindow(order, returnDays).canConfirm) {
      return { ok: false, error: order.dispute ? "You've reported a problem with this order; our team will follow up." : "This order can't be confirmed right now." };
    }
    const at = new Date().toISOString();
    if (order.status === "shipped") {
      await transitionLocked(order.id, "delivered", "customer", { note: "Buyer confirmed it arrived" });
    }
    const done = await transitionLocked(order.id, "completed", "customer", { note: "Buyer confirmed the item is as described", patch: { confirmedAt: at } });
    return { ok: true, order: done };
  });
}

/** The buyer reports a problem: the order is held (no auto-release) until staff resolve it. */
export async function openDispute(id: string, token: string, reason: DisputeReason, details: string): Promise<BuyerResult> {
  const { returnDays } = await getLegal();
  return withLock(`order:${id.toUpperCase()}`, async (): Promise<BuyerResult> => {
    const order = await getOrder(id);
    if (!order || !token || order.token !== token) return { ok: false, error: "Order not found." };
    if (order.dispute) return { ok: false, error: "You've already reported a problem with this order." };
    if (!buyerWindow(order, returnDays).canReport) {
      return { ok: false, error: `Problems can be reported up to ${returnDays} day${returnDays === 1 ? "" : "s"} after delivery. Please message us on WhatsApp.` };
    }
    const at = new Date().toISOString();
    const dispute: OrderDispute = { reason, details, openedAt: at, status: "open" };
    const saved = await saveOrder({
      ...order,
      dispute,
      history: [...order.history, { at, status: "note", by: "customer", note: `Reported a problem: ${DISPUTE_REASONS[reason]}. ${details}`.slice(0, 1200) }],
    });
    await logAudit({ by: "customer", action: "order.dispute", target: order.id, detail: DISPUTE_REASONS[reason] }).catch(() => undefined);
    notifyDisputeOpened(saved);
    return { ok: true, order: saved };
  });
}

/**
 * Staff resolve a dispute. "release" completes the order (escrow to the seller);
 * "refund" records the outcome and the caller then refunds the order.
 */
export async function resolveDispute(id: string, by: string, outcome: "refund" | "release", resolution: string): Promise<Order> {
  return withLock(`order:${id.toUpperCase()}`, async () => {
    const order = await getOrder(id);
    if (!order) throw new Error(`Order ${id} not found`);
    if (!order.dispute || order.dispute.status !== "open") throw new Error("This order has no open dispute.");
    const dispute: OrderDispute = { ...order.dispute, status: "resolved", outcome, resolution, resolvedAt: new Date().toISOString(), resolvedBy: by };
    if (outcome === "release") {
      if (order.status === "shipped") await transitionLocked(order.id, "delivered", by, { note: "Delivery confirmed while resolving the dispute" });
      return transitionLocked(order.id, "completed", by, { note: `Dispute resolved, escrow released. ${resolution}`.trim(), patch: { dispute } });
    }
    const saved = await saveOrder({
      ...order,
      dispute,
      history: [...order.history, { at: dispute.resolvedAt!, status: "note", by, note: `Dispute resolved in the buyer's favour. ${resolution}`.trim() }],
    });
    await logAudit({ by, action: "order.dispute_resolved", target: order.id, detail: `refund: ${resolution}`.slice(0, 200) }).catch(() => undefined);
    return saved;
  });
}

/** Complete delivered orders whose return window has passed with no problem reported. Returns how many. */
export async function autoCompleteDelivered(): Promise<number> {
  const { returnDays } = await getLegal();
  const now = Date.now();
  const due = (await listOrders()).filter((o) => {
    if (o.status !== "delivered" || o.dispute) return false;
    const from = deliveredAt(o);
    return !!from && Date.parse(from) + returnDays * DAY <= now;
  });
  let done = 0;
  for (const o of due) {
    await transitionOrder(o.id, "completed", "system", { note: `No problem reported within ${returnDays} days; escrow released` })
      .then(() => done++)
      .catch(() => undefined);
  }
  return done;
}
