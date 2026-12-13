"use client";
import Link from "next/link";
import { money } from "@/lib/billing/contract";
import type { FinancialEvidence } from "@/lib/reporting/financial";
type Evidence = Omit<FinancialEvidence, "evidence"> & {
  dailyPage: number;
  dailyTotal: number;
  evidenceTotal: number;
};
export function FinancialReport({
  info,
  runId,
  href,
}: {
  info: Evidence;
  runId: string;
  href: (patch: Record<string, string | number>) => string;
}) {
  const labels = ["0–30 days", "31–60 days", "61–90 days", "91+ days"];
  return (
    <section className="card padded billing-stack" id="financial-reconciliation">
      <h2>Financial reconciliation</h2>
      <p>
        Recorded history through {info.cutoffDay} ·{" "}
        {info.partialDay
          ? "Current day, captured at report generation"
          : "Historical end-of-day cutoff"}
        . All amounts are USD.
      </p>
      <div className="report-metric-grid">
        <div>
          <h3>Cutoff ledger equation</h3>
          <p>
            Patient {money(info.patientMinor)} + insurance pending {money(info.insuranceMinor)} −
            unapplied credit {money(info.creditMinor)} = net {money(info.closingMinor)}
          </p>
          <strong>Equation difference: {money(info.equationDifferenceMinor)}</strong>
        </div>
        <div>
          <h3>Receipt provenance in period</h3>
          <p>
            Manual synthetic receipts: {money(info.manualReceiptsMinor)}
            <br />
            Portal simulations: {money(info.portalReceiptsMinor)}
            <br />
            Payer remittance simulations: {money(info.payerReceiptsMinor)}
          </p>
          <small>
            Bank settlement: unavailable. Allocations redistribute credit; they are not new
            receipts.
          </small>
        </div>
      </div>
      <details>
        <summary>Aging and collection controls at cutoff</summary>
        <p>
          Held by disputes: {money(info.heldMinor)} · Deferred under arrangements:{" "}
          {money(info.deferredMinor)} · Eligible: {money(info.eligibleMinor)}
        </p>
        <p>
          Per-patient credit offset: {money(info.creditOffsetMinor)} · Additional amount requested:{" "}
          {money(info.requestedMinor)}
        </p>
        <div className="financial-aging">
          <strong>Age from recorded responsibility</strong>
          <strong>Patient</strong>
          <strong>Insurance pending</strong>
          {labels.map((l, i) => (
            <div className="financial-aging-row" key={l}>
              <span>{l}</span>
              <span>{money(info.patientAging[i])}</span>
              <span>{money(info.insuranceAging[i])}</span>
            </div>
          ))}
        </div>
        <small>
          Credit is applied to collection guidance within each patient account; one patient's credit
          cannot reduce another patient's requested amount.
        </small>
      </details>
      <div className="billing-actions">
        <a href={`/api/reports/${runId}/export?kind=financial`}>
          Export cutoff financial evidence CSV
        </a>
        <a href={`/api/reports/${runId}/export?kind=daily`}>Export daily reconciliation CSV</a>
        <span>{info.evidenceTotal} preserved evidence records</span>
      </div>
      <details>
        <summary>Daily ledger reconciliation · {info.dailyTotal} clinic days</summary>
        <p>
          Opening + charges + signed adjustments + net transfers − manual receipts − portal
          simulations − payer simulations = closing. A reversal can make a receipt subtotal negative
          on its correction day.
        </p>
        {info.daily.map((d) => (
          <article className="work-row" key={d.day}>
            <div className="inventory-position">
              <strong>
                {d.day} · Closing {money(d.closingMinor)} · Difference {money(d.differenceMinor)}
              </strong>
              <p>
                Opening {money(d.openingMinor)} · Charges {money(d.chargesMinor)} ·
                Adjustments/voids {money(d.adjustmentsMinor)} · Transfers {money(d.transfersMinor)}
              </p>
              <p>
                Manual receipts {money(d.manualReceiptsMinor)} · Portal simulations{" "}
                {money(d.portalReceiptsMinor)} · Payer simulations {money(d.payerReceiptsMinor)}
              </p>
              <small>
                Signed allocation movement {money(d.allocationMinor)} · Noncash redistribution · Net
                ledger change {money(d.changeMinor)}
              </small>
            </div>
          </article>
        ))}
        <nav className="billing-actions" aria-label="Daily reconciliation pages">
          <span>
            Page {info.dailyPage} · {info.dailyTotal} days
          </span>
          {info.dailyPage > 1 && (
            <Link href={href({ dayPage: info.dailyPage - 1 }) + "#financial-reconciliation"}>
              Previous
            </Link>
          )}
          {info.dailyPage * 20 < info.dailyTotal && (
            <Link href={href({ dayPage: info.dailyPage + 1 }) + "#financial-reconciliation"}>
              Next
            </Link>
          )}
        </nav>
      </details>
    </section>
  );
}
