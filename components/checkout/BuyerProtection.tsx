"use client";

import { useActionState, useState } from "react";
import { confirmReceiptAction, reportProblemAction, type BuyerActionState } from "@/app/(store)/order/[id]/buyer-actions";
import { Icon } from "../Icon";

// "Has it arrived?" on the order page: confirm the item is as described (escrow is
// released) or report a problem (escrow stays on hold until JDHub resolves it).

export function BuyerProtection({
  orderId,
  token,
  canConfirm,
  canReport,
  until,
  returnDays,
  reasons,
  shipped,
}: {
  orderId: string;
  token: string;
  canConfirm: boolean;
  canReport: boolean;
  /** When the check window closes (ISO), once delivered. */
  until?: string;
  returnDays: number;
  reasons: [string, string][];
  /** Still on its way (not yet marked delivered). */
  shipped: boolean;
}) {
  const [mode, setMode] = useState<"idle" | "confirm" | "report">("idle");
  const [confirmState, confirmAction, confirming] = useActionState<BuyerActionState, FormData>(confirmReceiptAction, {});
  const [reportState, reportAction, reporting] = useActionState<BuyerActionState, FormData>(reportProblemAction, {});
  const done = confirmState.ok ? confirmState : reportState.ok ? reportState : null;

  if (done) {
    return (
      <section className="jdc-in-up rounded-tile border-2 border-ok bg-[#e6f6ec] p-5 sm:p-6" role="status">
        <p className="flex items-center gap-2 text-[16px] font-bold text-ok">
          <Icon name="checkCircle" size={22} /> {done.message}
        </p>
      </section>
    );
  }

  const deadline = until
    ? new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeZone: "Africa/Lagos" }).format(new Date(until))
    : null;

  return (
    <section className="jdc-in-up rounded-tile border-2 border-ink p-5 sm:p-6" aria-labelledby="bp-h">
      <h2 id="bp-h" className="flex items-center gap-2 text-[18px] font-bold">
        <Icon name="shield" size={22} /> {shipped ? "Has your order arrived?" : "Is everything as described?"}
      </h2>
      <p className="mt-2 text-[14px] text-ink-2">
        Your payment is held in escrow. Check the item matches its grade, then confirm so the seller is paid.
        {deadline
          ? ` If something's wrong, report it by ${deadline}; otherwise the order completes automatically.`
          : ` You have ${returnDays} day${returnDays === 1 ? "" : "s"} after delivery to report a problem.`}
      </p>

      {mode === "idle" && (
        <div className="mt-4 flex flex-wrap gap-2">
          {canConfirm && (
            <button type="button" className="btn btn-primary" onClick={() => setMode("confirm")}>
              <Icon name="check" size={18} /> It arrived, all good
            </button>
          )}
          {canReport && (
            <button type="button" className="btn btn-outline" onClick={() => setMode("report")}>
              <Icon name="alert" size={18} /> Report a problem
            </button>
          )}
        </div>
      )}

      {mode === "confirm" && (
        <form action={confirmAction} className="mt-4 rounded-xl bg-stage p-4">
          <input type="hidden" name="orderId" value={orderId} />
          <input type="hidden" name="token" value={token} />
          <p className="text-[14px] font-bold">Confirm the item arrived and matches its grade?</p>
          <p className="mt-1 text-[13px] text-ink-2">This releases your payment to the seller. You can&apos;t report a problem afterwards.</p>
          {confirmState.error && <p role="alert" className="mt-3 text-[13px] font-bold text-sale">{confirmState.error}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <button className="btn btn-primary" disabled={confirming}>
              {confirming ? "Confirming…" : "Yes, confirm"}
            </button>
            <button type="button" className="btn btn-outline" onClick={() => setMode("idle")}>
              Not yet
            </button>
          </div>
        </form>
      )}

      {mode === "report" && (
        <form action={reportAction} className="mt-4 space-y-3 rounded-xl bg-stage p-4">
          <input type="hidden" name="orderId" value={orderId} />
          <input type="hidden" name="token" value={token} />
          <label className="block">
            <span className="mb-1.5 block text-[14px] font-bold">What&apos;s wrong?</span>
            <select name="reason" className="field" defaultValue={shipped ? "not-received" : "not-as-described"}>
              {reasons.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[14px] font-bold">Tell us what happened</span>
            <textarea
              name="details"
              required
              minLength={10}
              maxLength={1000}
              rows={4}
              className="field h-auto py-3"
              placeholder="e.g. The screen has a crack that wasn't in the photos or the grade."
            />
          </label>
          <p className="text-[12px] text-muted">Keep the item and its packaging. Photos help: you can send them to us on WhatsApp.</p>
          {reportState.error && <p role="alert" className="text-[13px] font-bold text-sale">{reportState.error}</p>}
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-primary" disabled={reporting}>
              {reporting ? "Sending…" : "Send report"}
            </button>
            <button type="button" className="btn btn-outline" onClick={() => setMode("idle")}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
