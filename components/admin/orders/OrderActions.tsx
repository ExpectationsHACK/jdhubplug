"use client";

import { useActionState, useState } from "react";
import { transitionOrderAction, type OrderActionState } from "@/app/admin/(panel)/orders/actions";
import type { DeliveryMethod, OrderStatus } from "@/lib/types";
import { inputCls, labelCls } from "../ui";
import { Dialog } from "./Dialog";

// Status buttons for the order detail page. Only transitions allowed by ORDER_FLOW are
// passed in (and the server re-checks), so the admin can never pick an invalid move.

type Field =
  | { kind?: "text"; name: string; label: string; placeholder: string; maxLength?: number; type?: string }
  | { kind: "select"; name: string; label: string; options: string[] }
  | { kind: "radio"; name: string; label: string; options: { value: string; label: string; hint: string }[] };

type Step = {
  label: string;
  /** Opens a dialog before submitting (for inputs or a confirmation). */
  dialog?: { title: string; body: React.ReactNode; confirm: string; fields?: Field[] };
  danger?: boolean;
};

export const COURIERS = ["JDHub rider", "GIG Logistics", "DHL", "Kwik Delivery", "Sendbox", "Red Star Express", "Other"];

type Ctx = { delivery: DeliveryMethod; total: string; method: string; paystackRefund: boolean };

function stepFor(next: OrderStatus, ctx: Ctx): Step {
  switch (next) {
    case "paid":
      return {
        label: "Mark paid",
        dialog: {
          title: "Mark as paid",
          body: (
            <>
              Confirm you&apos;ve received <b>{ctx.total}</b> by {ctx.method}. The money is held in escrow until the buyer confirms delivery.
            </>
          ),
          confirm: "Mark paid",
          fields: [{ name: "reference", label: "Payment reference (optional)", placeholder: "e.g. bank narration or Paystack ref", maxLength: 120 }],
        },
      };
    case "processing":
      return { label: "Start processing" };
    case "shipped":
      return {
        label: ctx.delivery === "pickup" ? "Ready at hub" : "Mark shipped",
        dialog: {
          title: ctx.delivery === "pickup" ? "Ready for pickup" : "Mark as shipped",
          body:
            ctx.delivery === "pickup"
              ? "Let the buyer know their order is waiting at the hub."
              : "The courier and tracking number go into the buyer's message and on their order page.",
          confirm: ctx.delivery === "pickup" ? "Mark ready" : "Mark shipped",
          fields:
            ctx.delivery === "pickup"
              ? [{ name: "note", label: "Hub note (optional)", placeholder: "e.g. Ask for Tunde at the front desk", maxLength: 500 }]
              : [
                  { kind: "select", name: "courier", label: "Courier", options: COURIERS },
                  { name: "courierOther", label: "Courier name (if Other)", placeholder: "e.g. ABC Logistics", maxLength: 60 },
                  { name: "trackingNumber", label: "Tracking number (optional)", placeholder: "e.g. GL123456789", maxLength: 60 },
                  { name: "trackingUrl", label: "Tracking link (optional)", placeholder: "https://…", maxLength: 300, type: "url" },
                  { name: "note", label: "Note for the buyer (optional)", placeholder: "e.g. Rider will call before arriving", maxLength: 500 },
                ],
        },
      };
    case "delivered":
      return { label: "Mark delivered" };
    case "completed":
      return {
        label: "Complete",
        dialog: {
          title: "Complete this order?",
          body: "Do this once the buyer has confirmed the item is as described. Escrow is released to the seller.",
          confirm: "Complete order",
        },
      };
    case "cancelled":
      return {
        label: "Cancel order",
        danger: true,
        dialog: {
          title: "Cancel this order?",
          body: "The reservation is released and every item goes straight back on sale. This can't be undone.",
          confirm: "Cancel order",
          fields: [{ name: "note", label: "Reason (optional)", placeholder: "e.g. Buyer changed their mind", maxLength: 500 }],
        },
      };
    case "refunded":
      return {
        label: "Refund",
        danger: true,
        dialog: {
          title: "Refund this order?",
          body: (
            <>
              Refund <b>{ctx.total}</b> to the buyer. Stock for every item is restored once and goes back on sale. This can&apos;t be undone.
            </>
          ),
          confirm: "Refund order",
          fields: [
            ...(ctx.paystackRefund ? [REFUND_METHOD] : []),
            { name: "reference", label: ctx.paystackRefund ? "Transfer reference (only if you paid it back by hand)" : "Transfer reference (optional)", placeholder: "e.g. bank transfer reference", maxLength: 120 },
            { name: "note", label: "Reason (optional)", placeholder: "e.g. Item failed inspection", maxLength: 500 },
          ],
        },
      };
    default:
      return { label: next };
  }
}

export const REFUND_METHOD: Field = {
  kind: "radio",
  name: "refundMethod",
  label: "How should the money go back?",
  options: [
    { value: "paystack", label: "Refund to their card (Paystack)", hint: "Sent automatically. Arrives in a few working days." },
    { value: "manual", label: "I've paid it back another way", hint: "Bank transfer or cash. Record it here." },
  ],
};

/** One dialog field: text input, select or radio group. */
export function FieldInput({ field, autoFocus }: { field: Field; autoFocus?: boolean }) {
  if (field.kind === "select") {
    return (
      <label className="block">
        <span className={labelCls}>{field.label}</span>
        <select name={field.name} className={inputCls} defaultValue={field.options[0]} autoFocus={autoFocus}>
          {field.options.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      </label>
    );
  }
  if (field.kind === "radio") {
    return (
      <fieldset>
        <legend className={labelCls}>{field.label}</legend>
        <div className="mt-1 space-y-2">
          {field.options.map((o, i) => (
            <label key={o.value} className="flex cursor-pointer gap-3 rounded-xl border border-line p-3 has-[:checked]:border-ink">
              <input type="radio" name={field.name} value={o.value} defaultChecked={i === 0} className="mt-1" />
              <span>
                <span className="block text-[14px] font-bold">{o.label}</span>
                <span className="block text-[12px] text-muted">{o.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
    );
  }
  return (
    <label className="block">
      <span className={labelCls}>{field.label}</span>
      <input name={field.name} type={field.type ?? "text"} className={inputCls} placeholder={field.placeholder} maxLength={field.maxLength ?? 500} autoComplete="off" autoFocus={autoFocus} />
    </label>
  );
}

export function OrderActions({
  id,
  allowed,
  delivery,
  total,
  method,
  canWrite,
  paystackRefund = false,
}: {
  id: string;
  allowed: OrderStatus[];
  delivery: DeliveryMethod;
  total: string;
  method: string;
  canWrite: boolean;
  /** The order was paid through Paystack, so a refund can go back to the card automatically. */
  paystackRefund?: boolean;
}) {
  const [open, setOpen] = useState<OrderStatus | null>(null);
  // Which move the latest result belongs to, so an old error doesn't show in a new dialog.
  const [submitted, setSubmitted] = useState<OrderStatus | null>(null);
  const [state, action, pending] = useActionState<OrderActionState, FormData>(async (prev, form) => {
    const res = await transitionOrderAction(prev, form);
    // Close the dialog once the server confirms the move.
    if (res.ok) setOpen(null);
    return res;
  }, {});
  const ctx: Ctx = { delivery, total, method, paystackRefund };

  if (!allowed.length) return null;
  if (!canWrite) return <p className="text-[13px] text-muted">Your role can view orders but not change them.</p>;

  // The first non-destructive move is the primary call to action.
  const primary = allowed.find((s) => !stepFor(s, ctx).danger);
  const dialogStep = open ? stepFor(open, ctx) : null;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        {allowed.map((next) => {
          const step = stepFor(next, ctx);
          const cls = step.danger ? "btn border-line! bg-white text-sale hover:border-sale!" : next === primary ? "btn btn-primary" : "btn btn-outline";
          if (step.dialog) {
            return (
              <button key={next} type="button" className={cls} onClick={() => setOpen(next)} disabled={pending}>
                {step.label}
              </button>
            );
          }
          return (
            <form key={next} action={action} onSubmit={() => setSubmitted(next)}>
              <input type="hidden" name="id" value={id} />
              <input type="hidden" name="next" value={next} />
              <button className={cls} disabled={pending}>
                {pending ? "Saving…" : step.label}
              </button>
            </form>
          );
        })}
      </div>

      <p role="status" aria-live="polite" className="mt-2 min-h-[1.25rem] text-[13px]">
        {state.error ? <span className="font-bold text-sale">{state.error}</span> : state.ok && state.message ? <span className="font-bold text-ok">{state.message}</span> : null}
      </p>

      {dialogStep?.dialog && open && (
        <Dialog open onClose={() => setOpen(null)} title={dialogStep.dialog.title} description={dialogStep.dialog.body} tone={dialogStep.danger ? "danger" : "default"}>
          <form action={action} onSubmit={() => setSubmitted(open)} className="space-y-4">
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="next" value={open} />
            {dialogStep.dialog.fields?.map((f, i) => <FieldInput key={f.name} field={f} autoFocus={i === 0} />)}
            {state.error && submitted === open && (
              <p role="alert" className="rounded-xl bg-[#fde8ef] px-3 py-2 text-[13px] font-bold text-sale">
                {state.error}
              </p>
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className="btn btn-outline" onClick={() => setOpen(null)}>
                Back
              </button>
              <button className={`btn ${dialogStep.danger ? "bg-sale text-white hover:bg-[#b8003c]" : "btn-primary"}`} disabled={pending} autoFocus={!dialogStep.dialog.fields?.length}>
                {pending ? "Saving…" : dialogStep.dialog.confirm}
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}
