"use server";

import { refresh } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { confirmReceipt, DISPUTE_REASONS, openDispute } from "@/lib/orders";
import { clientIp } from "@/lib/request-ip";
import { rateLimit } from "@/lib/store";
import type { DisputeReason } from "@/lib/types";

// Buyer protection on the order page. The order token proves the caller is the buyer
// (it works for guests too); lib/orders.ts checks the status and the return window.

export type BuyerActionState = { ok?: boolean; error?: string; message?: string };

const ID_RE = /^[A-Za-z0-9-]{3,30}$/;
const TOKEN_RE = /^[a-f0-9]{16,64}$/i;

const clean = (v: FormDataEntryValue | null, max: number) =>
  String(v ?? "")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    .trim()
    .slice(0, max);

/** "It arrived and it's as described": completes the order and releases escrow. Fields: orderId, token. */
export async function confirmReceiptAction(_prev: BuyerActionState, form: FormData): Promise<BuyerActionState> {
  try {
    const id = clean(form.get("orderId"), 30);
    const token = clean(form.get("token"), 64);
    if (!ID_RE.test(id) || !TOKEN_RE.test(token)) return { error: "Order not found." };
    if (!(await rateLimit(`buyer:ip:${await clientIp()}`, 20, 3600))) return { error: "Too many attempts. Please try again later." };
    const res = await confirmReceipt(id, token);
    if (!res.ok) return { error: res.error };
    refresh();
    return { ok: true, message: "Thanks for confirming. Enjoy your purchase!" };
  } catch (e) {
    unstable_rethrow(e);
    console.error("[order] confirm receipt failed", e);
    return { error: "Something went wrong. Please try again or message us on WhatsApp." };
  }
}

/** Report a problem within the return window. Fields: orderId, token, reason, details. */
export async function reportProblemAction(_prev: BuyerActionState, form: FormData): Promise<BuyerActionState> {
  try {
    const id = clean(form.get("orderId"), 30);
    const token = clean(form.get("token"), 64);
    const reason = clean(form.get("reason"), 30) as DisputeReason;
    const details = clean(form.get("details"), 1000);
    if (!ID_RE.test(id) || !TOKEN_RE.test(token)) return { error: "Order not found." };
    if (!(reason in DISPUTE_REASONS)) return { error: "Choose what's wrong." };
    if (details.length < 10) return { error: "Tell us a little more (at least 10 characters) so we can help quickly." };
    if (!(await rateLimit(`buyer:ip:${await clientIp()}`, 20, 3600))) return { error: "Too many attempts. Please try again later." };
    const res = await openDispute(id, token, reason, details);
    if (!res.ok) return { error: res.error };
    refresh();
    return { ok: true, message: "Thanks. Your payment stays in escrow and our team will contact you within one working day." };
  } catch (e) {
    unstable_rethrow(e);
    console.error("[order] report problem failed", e);
    return { error: "Something went wrong. Please try again or message us on WhatsApp." };
  }
}
