"use client";

import { useActionState, useState } from "react";
import { resolveDisputeAction, type OrderActionState } from "@/app/admin/(panel)/orders/actions";
import { inputCls, labelCls } from "../ui";
import { FieldInput, REFUND_METHOD } from "./OrderActions";

// Resolve a problem the buyer reported: release escrow to the seller, or refund the buyer.

export function DisputePanel({ id, canWrite, paystackRefund, total }: { id: string; canWrite: boolean; paystackRefund: boolean; total: string }) {
  const [outcome, setOutcome] = useState<"release" | "refund">("refund");
  const [state, action, pending] = useActionState<OrderActionState, FormData>(resolveDisputeAction, {});
  if (!canWrite) return <p className="text-[13px] text-muted">Your role can view orders but not resolve disputes.</p>;
  if (state.ok) return <p className="text-[13px] font-bold text-ok">{state.message}</p>;

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="id" value={id} />
      <fieldset>
        <legend className={labelCls}>Outcome</legend>
        <div className="mt-1 grid gap-2 sm:grid-cols-2">
          {(
            [
              ["refund", "Refund the buyer", `Return ${total}. The items go back on sale.`],
              ["release", "Release escrow", "The item is as described. Complete the order."],
            ] as const
          ).map(([value, label, hint]) => (
            <label key={value} className="flex cursor-pointer gap-3 rounded-xl border border-line bg-white p-3 has-[:checked]:border-ink">
              <input type="radio" name="outcome" value={value} checked={outcome === value} onChange={() => setOutcome(value)} className="mt-1" />
              <span>
                <span className="block text-[14px] font-bold">{label}</span>
                <span className="block text-[12px] text-muted">{hint}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      {outcome === "refund" && (
        <>
          {paystackRefund && <FieldInput field={REFUND_METHOD} />}
          <label className="block">
            <span className={labelCls}>Transfer reference (only if you paid it back by hand)</span>
            <input name="reference" className={inputCls} maxLength={120} autoComplete="off" />
          </label>
        </>
      )}
      <label className="block">
        <span className={labelCls}>What was agreed with the buyer</span>
        <textarea name="resolution" required rows={3} maxLength={500} className={`${inputCls} h-auto py-2`} placeholder="e.g. Screen had a crack not shown in the grade; full refund agreed on WhatsApp." />
      </label>
      {state.error && (
        <p role="alert" className="rounded-xl bg-[#fde8ef] px-3 py-2 text-[13px] font-bold text-sale">
          {state.error}
        </p>
      )}
      <button className={`btn ${outcome === "refund" ? "bg-sale text-white hover:bg-[#b8003c]" : "btn-primary"}`} disabled={pending}>
        {pending ? "Saving…" : outcome === "refund" ? "Resolve and refund" : "Resolve and release escrow"}
      </button>
    </form>
  );
}
