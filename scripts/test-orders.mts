// Order/stock/offer integration test against the in-memory store.
// Run: npm run test:orders
process.env.JDHUB_MEMORY_ONLY = "1";
import { placeOrder, transitionOrder, sweepExpiredOrders } from "../lib/orders";
import { setStock, getProduct, saveOffer, getOfferStats, getSettings, saveSettings, getOrder } from "../lib/store";

const cust = { name: "Ada", phone: "08031234567", state: "Lagos", address: "1 Allen Ave" };
const assert = (c: unknown, m: string) => { if (!c) { console.error("FAIL", m); process.exitCode = 1; } else console.log("ok  ", m); };

const id = "iphone-13-1";
const before = await getProduct(id);
assert(before && before.stock === 1, `seeded ${id} stock=1 (got ${before?.stock})`);

// Two buyers race for the last unit.
const [a, b] = await Promise.all([
  placeOrder({ items: [{ productId: id, qty: 1 }], customer: cust, delivery: "delivery", paymentMethod: "transfer" }),
  placeOrder({ items: [{ productId: id, qty: 1 }], customer: cust, delivery: "delivery", paymentMethod: "transfer" }),
]);
assert([a, b].filter((r) => r.ok).length === 1, "exactly one of two concurrent buyers gets the last unit");
const loser = [a, b].find((r) => !r.ok)!;
assert(!loser.ok && /sold out/.test(loser.error), `loser told it sold out: ${!loser.ok && loser.error}`);
const after = await getProduct(id);
assert(after!.stock === 0 && after!.sold === 1, `stock 0 sold 1 after purchase (got ${after!.stock}/${after!.sold})`);

const won = (a.ok ? a : b) as Extract<typeof a, { ok: true }>;
assert(won.order.total === won.order.subtotal + won.order.deliveryFee, "total = subtotal + delivery");
await transitionOrder(won.order.id, "cancelled", "test");
await transitionOrder(won.order.id, "cancelled", "test"); // idempotent
const restocked = await getProduct(id);
assert(restocked!.stock === 1 && restocked!.sold === 0, `cancel restores stock once (got ${restocked!.stock}/${restocked!.sold})`);

let threw = false;
try { await transitionOrder(won.order.id, "paid", "test"); } catch { threw = true; }
assert(threw, "can't pay a cancelled order");

// Offer: 10% off phones, usage limit 1.
const now = Date.now();
await saveOffer({ code: "Phone10", title: "t", headline: "h", description: "d", discount: { type: "percent", value: 10 }, scope: { type: "categories", categories: ["phones"] }, startsAt: new Date(now - 1000).toISOString(), endsAt: new Date(now + 86400000).toISOString(), active: true, usageLimit: 1, createdAt: "", updatedAt: "" });
const o1 = await placeOrder({ items: [{ productId: id, qty: 1 }, { productId: "airpods-pro-2-1", qty: 2 }], offerCode: "PHONE10", customer: cust, delivery: "pickup", pickupHub: "Lagos", paymentMethod: "transfer" });
assert(o1.ok, `offer order placed ${!o1.ok ? o1.error : ""}`);
if (o1.ok) {
  const phone = o1.order.lines.find((l) => l.productId === id)!;
  const pods = o1.order.lines.find((l) => l.productId !== id)!;
  assert(phone.finalUnitPrice === Math.round(phone.unitPrice * 0.9 / 50) * 50, `phone discounted 10% (${phone.unitPrice} -> ${phone.finalUnitPrice})`);
  assert(pods.finalUnitPrice === pods.unitPrice, "accessory not discounted by phones-only offer");
  assert(o1.order.deliveryFee === 0, "pickup has no delivery fee");
  assert(o1.order.offerCode === "phone10", "offer code normalised on order");
  const st = await getOfferStats("phone10");
  assert(st.orders === 1 && st.revenue === o1.order.total, `offer stats recorded ${JSON.stringify(st)}`);
}
// Usage limit reached -> offer no longer applies, order still placed at full price? (offer not-live -> order placed without discount)
const o2 = await placeOrder({ items: [{ productId: "airpods-pro-2-1", qty: 1 }], offerCode: "phone10", customer: cust, delivery: "delivery", paymentMethod: "transfer" });
assert(o2.ok && !o2.order.offerCode && o2.order.discount === 0, "exhausted offer not applied");

// Over-ordering stock
await setStock("airpods-pro-2-1", 4);
const pods = await getProduct("airpods-pro-2-1");
const big = await placeOrder({ items: [{ productId: "airpods-pro-2-1", qty: pods!.stock + 1 }], customer: cust, delivery: "delivery", paymentMethod: "transfer" });
assert(!big.ok && /Only/.test(big.error), `can't order more than in stock: ${!big.ok && big.error}`);

// Reservation expiry
const s = await getSettings(); await saveSettings({ ...s, reservationMinutes: 0 });
const exp = await placeOrder({ items: [{ productId: "airpods-pro-2-1", qty: 1 }], customer: cust, delivery: "delivery", paymentMethod: "transfer" });
const stockBeforeSweep = (await getProduct("airpods-pro-2-1"))!.stock;
await new Promise((r) => setTimeout(r, 20));
const n = await sweepExpiredOrders();
const stockAfterSweep = (await getProduct("airpods-pro-2-1"))!.stock;
assert(n >= 1 && stockAfterSweep > stockBeforeSweep, `expired unpaid orders cancelled and restocked (${n} swept, stock ${stockBeforeSweep}->${stockAfterSweep})`);
if (exp.ok) assert((await getOrder(exp.order.id))!.status === "cancelled", "expired order marked cancelled");
// Paid orders are never swept
if (o1.ok) { await transitionOrder(o1.order.id, "paid", "test", { paymentReference: "ref1" }); const p = await getOrder(o1.order.id); assert(p!.status === "paid" && !p!.reservedUntil && p!.payment.paidAt, "paid order clears reservation"); }
if (o1.ok) { const st = await getOfferStats("phone10"); assert(st.paid === 1 && st.orders === 1, `paid offer use counted ${JSON.stringify(st)}`); }

// Limited offer under concurrent checkouts: exactly one order gets the last use.
await saveSettings({ ...(await getSettings()), reservationMinutes: 60 });
await setStock("airpods-pro-2-1", 20);
await saveOffer({ code: "LAST1", title: "t", headline: "h", description: "d", discount: { type: "percent", value: 5 }, scope: { type: "all" }, startsAt: new Date(now - 1000).toISOString(), endsAt: new Date(now + 86400000).toISOString(), active: true, usageLimit: 1, createdAt: "", updatedAt: "" });
const race = await Promise.all(Array.from({ length: 6 }, () => placeOrder({ items: [{ productId: "airpods-pro-2-1", qty: 1 }], offerCode: "LAST1", customer: cust, delivery: "pickup", pickupHub: "Lagos", paymentMethod: "transfer" })));
const winners = race.filter((r) => r.ok && r.order.offerCode === "last1");
assert(winners.length === 1, `limited offer used exactly once under concurrency (${winners.length})`);
assert((await getOfferStats("last1")).orders === 1, "offer counter matches the one use");
// An unpaid order that's cancelled gives its use back.
if (winners[0]?.ok) {
  await transitionOrder(winners[0].order.id, "cancelled", "test");
  assert((await getOfferStats("last1")).orders === 0, "cancelled unpaid order releases its offer use");
}

// ---------------------------------------------------------------- Buyer protection
{
  const { confirmReceipt, openDispute, resolveDispute, autoCompleteDelivered, buyerWindow } = await import("../lib/orders");
  const { refundOrder } = await import("../lib/refunds");
  const { saveOrder } = await import("../lib/store");
  await setStock("galaxy-buds2-pro-2", 10);
  const place = async () => {
    const r = await placeOrder({ items: [{ productId: "galaxy-buds2-pro-2", qty: 1 }], customer: cust, delivery: "delivery", paymentMethod: "transfer" });
    if (!r.ok) throw new Error(r.error);
    await transitionOrder(r.order.id, "paid", "test");
    return r.order;
  };

  // Shipped with courier details, then the buyer confirms: completed in one step.
  const a = await place();
  await transitionOrder(a.id, "shipped", "test", { shipment: { courier: "GIG Logistics", trackingNumber: "GL123", at: new Date().toISOString() } });
  assert((await getOrder(a.id))!.shipment?.trackingNumber === "GL123", "shipment details saved on shipped");
  assert(!(await confirmReceipt(a.id, "wrong-token")).ok, "confirm needs the order token");
  const conf = await confirmReceipt(a.id, a.token);
  assert(conf.ok && conf.order.status === "completed" && !!conf.order.confirmedAt, "buyer confirmation completes a shipped order");

  // A dispute blocks confirmation and auto-completion until resolved.
  const b = await place();
  await transitionOrder(b.id, "shipped", "test");
  await transitionOrder(b.id, "delivered", "test");
  const d = await openDispute(b.id, b.token, "damaged", "Cracked screen on arrival");
  assert(d.ok && d.order.dispute?.status === "open", "buyer can report a problem after delivery");
  assert(!(await openDispute(b.id, b.token, "other", "again please")).ok, "only one report per order");
  assert(!(await confirmReceipt(b.id, b.token)).ok, "can't confirm while a problem is open");
  // Age the delivery past the window: still not auto-completed because of the dispute.
  const aged = (await getOrder(b.id))!;
  await saveOrder({ ...aged, history: aged.history.map((h) => (h.status === "delivered" ? { ...h, at: "2020-01-01T00:00:00.000Z" } : h)) });
  await autoCompleteDelivered();
  assert((await getOrder(b.id))!.status === "delivered", "open dispute blocks auto-completion");
  await resolveDispute(b.id, "test", "refund", "Refund agreed");
  const ref = await refundOrder(b.id, "test", { method: "manual", reference: "TRF-1" });
  assert(ref.ok && ref.order.status === "refunded" && ref.order.refund?.reference === "TRF-1" && ref.order.restocked === true, "manual refund recorded and stock restored");
  assert(!(await refundOrder(b.id, "test", { method: "manual" })).ok, "can't refund twice");
  assert(!(await refundOrder(b.id, "test", { method: "paystack" })).ok, "paystack refund refused for a transfer order");

  // No problem reported within the window: auto-completed.
  const c = await place();
  await transitionOrder(c.id, "shipped", "test");
  await transitionOrder(c.id, "delivered", "test");
  const cd = (await getOrder(c.id))!;
  assert(buyerWindow(cd, 7).canReport, "report window open right after delivery");
  await saveOrder({ ...cd, history: cd.history.map((h) => (h.status === "delivered" ? { ...h, at: "2020-01-01T00:00:00.000Z" } : h)) });
  assert(!buyerWindow((await getOrder(c.id))!, 7).canReport, "report window closes after the return days");
  const n = await autoCompleteDelivered();
  assert(n >= 1 && (await getOrder(c.id))!.status === "completed", "delivered order auto-completes after the window");

  // Resolving in the seller's favour releases escrow.
  const e2 = await place();
  await transitionOrder(e2.id, "shipped", "test");
  await openDispute(e2.id, e2.token, "not-received", "Not here yet after a week");
  const rel = await resolveDispute(e2.id, "test", "release", "Courier proof of delivery shared");
  assert(rel.status === "completed" && rel.dispute?.outcome === "release", "release outcome completes the order");

  // Unpaid orders can't be refunded (cancel instead).
  const u = await placeOrder({ items: [{ productId: "galaxy-buds2-pro-2", qty: 1 }], customer: cust, delivery: "delivery", paymentMethod: "transfer" });
  if (u.ok) assert(!(await refundOrder(u.order.id, "test", { method: "manual" })).ok, "unpaid orders can't be refunded");
}
