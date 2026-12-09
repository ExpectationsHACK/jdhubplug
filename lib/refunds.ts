import "server-only";

import { transitionOrder } from "./orders";
import { refundTransaction } from "./paystack";
import { getOrder, logAudit, saveOrder, withLock } from "./store";
import type { Order, OrderRefund } from "./types";

// Refunds. A paid Paystack order is refunded to the buyer's card through Paystack's
// API before the order moves to "refunded"; anything else (bank transfer, WhatsApp,
// cash) is marked refunded with the reference of the payment staff made by hand.

export type RefundResult = { ok: true; order: Order; message: string } | { ok: false; error: string };

/** Whether this order's money can go back through Paystack automatically. */
export const canRefundOnPaystack = (o: Pick<Order, "payment">) => o.payment.method === "paystack" && !!o.payment.paidAt && !!o.payment.reference;

export async function refundOrder(
  id: string,
  by: string,
  opts: { method: "paystack" | "manual"; reference?: string; note?: string },
): Promise<RefundResult> {
  const order = await getOrder(id);
  if (!order) return { ok: false, error: `Order ${id} not found.` };
  if (order.status === "refunded") return { ok: false, error: "This order is already refunded." };
  if (!order.payment.paidAt) return { ok: false, error: "This order was never paid, so there is nothing to refund. Cancel it instead." };

  const at = new Date().toISOString();
  let refund: OrderRefund;
  if (opts.method === "paystack") {
    if (!canRefundOnPaystack(order)) return { ok: false, error: "This order wasn't paid through Paystack. Refund it by hand and record it as a manual refund." };
    const res = await refundTransaction(order.payment.reference!, { note: `Order ${order.id}${opts.note ? `: ${opts.note}` : ""}` });
    if (!res.ok) return { ok: false, error: `Paystack didn't accept the refund: ${res.error}` };
    refund = { amount: order.total, method: "paystack", reference: res.data.id != null ? String(res.data.id) : undefined, status: res.data.status || "pending", at, by };
  } else {
    refund = { amount: order.total, method: "manual", reference: opts.reference || undefined, status: "done", at, by };
  }

  const note = [
    refund.method === "paystack" ? "Refunded to the buyer's card through Paystack" : "Refunded by hand",
    refund.reference ? `Ref: ${refund.reference}` : "",
    opts.note ?? "",
    "Stock restored",
  ]
    .filter(Boolean)
    .join(" · ");
  const done = await transitionOrder(order.id, "refunded", by, { note, refund });
  return {
    ok: true,
    order: done,
    message:
      refund.method === "paystack"
        ? "Refund sent to Paystack. The buyer's card is credited in a few working days. Stock is back on sale."
        : "Order marked refunded. Stock is back on sale.",
  };
}

/** Paystack webhook: update the refund status (refund.processed / refund.failed / refund.pending). */
export async function updateRefundStatus(reference: string, status: string) {
  const id = /^(JDH-\d+)-/i.exec(reference)?.[1]?.toUpperCase();
  if (!id) return false;
  return withLock(`order:${id}`, async () => {
    const order = await getOrder(id);
    if (!order?.refund || order.refund.method !== "paystack" || order.payment.reference !== reference) return false;
    if (order.refund.status === status) return false;
    const at = new Date().toISOString();
    await saveOrder({
      ...order,
      refund: { ...order.refund, status },
      history: [...order.history, { at, status: "note", by: "Paystack", note: `Refund ${status}` }],
    });
    await logAudit({ by: "Paystack", action: "order.refund_status", target: id, detail: status }).catch(() => undefined);
    return true;
  });
}
