"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { remittanceAction } from "@/app/remittance-actions";
import {
  remittanceAdapterId,
  scenarios,
  scenarioLabels,
  remittanceTotals,
  type RemittanceWorkspace,
} from "@/lib/remittances/contract";
import { money, invoiceBalance, sumMoney } from "@/lib/billing/contract";
import { PageHeading, Badge } from "./ui";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
export function RemittanceSimulator({
  targets,
  initial,
}: {
  targets: { id: string; claimId: string; label: string }[];
  initial: string;
}) {
  const [submission, setSubmission] = useState(
      targets.some((t) => t.id === initial) ? initial : "",
    ),
    [scenario, setScenario] = useState("SETTLED"),
    [reference, setReference] = useState(""),
    [pending, setPending] = useState(false),
    [error, setError] = useState("");
  const keys = useRef(new Map<string, string>()),
    router = useRouter();
  return (
    <section className="card padded">
      <p className="notice">
        Local simulated remittances only. Acceptance of a claim does not imply payment. The response
        must be reviewed before any ledger posting.
      </p>
      <Link href="/remittances">← Remittance inbox</Link>
      {!targets.length && (
        <p>
          No accepted claims are available. <Link href="/claims">Open the claims queue</Link> to
          complete a local claim simulation first.
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <form
        className="billing-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setPending(true);
          setError("");
          const input = {
              submissionId: submission,
              adapterId: remittanceAdapterId,
              scenario,
              reference,
            },
            fingerprint = JSON.stringify(input);
          if (!keys.current.has(fingerprint)) keys.current.set(fingerprint, crypto.randomUUID());
          try {
            const r = await remittanceAction("SIMULATE", {
              ...input,
              requestKey: keys.current.get(fingerprint),
            });
            if (!r.ok) setError(r.error);
            else router.push(`/remittances/${r.id}`);
          } catch {
            setError(
              "Connection unavailable. Retry unchanged details to safely open this remittance.",
            );
          } finally {
            setPending(false);
          }
        }}
      >
        <fieldset disabled={pending || !targets.length}>
          <label>
            Accepted submission
            <select
              aria-label="Accepted submission"
              required
              value={submission}
              onChange={(e) => setSubmission(e.target.value)}
            >
              <option value="">Choose a claim</option>
              {targets.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Remittance scenario
            <select
              aria-label="Remittance scenario"
              value={scenario}
              onChange={(e) => setScenario(e.target.value)}
            >
              {scenarios.map((s) => (
                <option key={s} value={s}>
                  {scenarioLabels[s]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Source reference (optional)
            <input
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              maxLength={100}
              placeholder="A unique local reference is generated when blank"
            />
          </label>
          <p className="muted">
            Reusing a payer/reference/submission returns the existing report when its contents
            agree. Conflicting contents are retained as an exception.
          </p>
          <button className="button primary">
            {pending ? "Receiving…" : "Receive simulated remittance"}
          </button>
        </fieldset>
      </form>
    </section>
  );
}
export function RemittanceEditor({
  initial,
  admin,
}: {
  initial: RemittanceWorkspace;
  admin: boolean;
}) {
  const [w, setW] = useState(initial),
    [note, setNote] = useState(initial.remittance.reviewedSnapshot?.note || ""),
    [patientConfirmed, setPatientConfirmed] = useState(
      !!initial.remittance.reviewedSnapshot?.patientConfirmed,
    ),
    [reviewed, setReviewed] = useState(false),
    [postConfirmed, setPostConfirmed] = useState(false),
    [reason, setReason] = useState(""),
    [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const keys = useRef(new Map<string, string>()),
    r = w.remittance,
    editable = ["RECEIVED", "REVIEWED"].includes(r.status),
    dirty =
      editable &&
      (note !== (r.reviewedSnapshot?.note || "") ||
        patientConfirmed !== !!r.reviewedSnapshot?.patientConfirmed);
  useUnsavedPatientChanges(dirty || !!reason);
  async function run(operation: string, extra: Record<string, unknown> = {}) {
    setPending(true);
    setError("");
    setMessage("");
    let input: Record<string, unknown> = { remittanceId: r.id, version: r.version, ...extra };
    if (["POST", "REVERSE"].includes(operation)) {
      input = { ...input, accountVersion: w.accountVersion };
      const fp = JSON.stringify({ operation, input });
      if (!keys.current.has(fp)) keys.current.set(fp, crypto.randomUUID());
      input.operationKey = keys.current.get(fp);
    }
    try {
      const result = await remittanceAction(operation, input);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setW(result.workspace);
      setNote(result.workspace.remittance.reviewedSnapshot?.note || "");
      setPatientConfirmed(!!result.workspace.remittance.reviewedSnapshot?.patientConfirmed);
      setReviewed(false);
      setPostConfirmed(false);
      if (operation !== "REVIEW") setReason("");
      setMessage(
        operation === "REVIEW"
          ? "Review recorded. Confirm the saved posting preview below."
          : operation === "POST"
            ? "Remittance posted to the synthetic ledger. No funds were moved."
            : operation === "REVERSE"
              ? "Posting reversed. Original entries and source records remain in history."
              : "Remittance dismissed. No ledger entries were posted.",
      );
    } catch {
      setError(
        "Connection unavailable. Your entries remain here. Retry unchanged details when connected.",
      );
    } finally {
      setPending(false);
    }
  }
  const data = r.data,
    totals = data ? remittanceTotals(data) : null,
    before = invoiceBalance(r.invoiceId, w.entries, w.allocations),
    patientDelta = sumMoney(
      w.plan.filter((e) => e.responsibility === "PATIENT").map((e) => e.amountMinor),
    ),
    insuranceDelta = sumMoney(
      w.plan.filter((e) => e.responsibility === "INSURANCE_PENDING").map((e) => e.amountMinor),
    );
  return (
    <div className="billing-stack remittance-workspace">
      <PageHeading
        eyebrow={`${w.patient.mrn} · REMITTANCE SANDBOX`}
        title={r.reference || "Remittance exception"}
        description={`${r.matched ? "Matched to" : "Requested for; report not matched to"} ${w.patient.firstName} ${w.patient.lastName} · ${w.invoice.number}`}
        action={
          <Link href={`/patients/${w.patient.id}/billing`} className="button secondary">
            Patient account
          </Link>
        }
      />
      <div className="billing-actions">
        <Link href="/remittances">← Remittance inbox</Link>
        <Link href={`/claims/${r.claimId}`}>Requested claim</Link>
        <Link href={`/billing/invoices/${r.invoiceId}`}>Source invoice</Link>
        <Badge status={r.status} />
        <a href={`/api/remittances/${r.id}`}>Preserved source JSON</a>
      </div>
      <p className="notice">
        Local simulation only. Payer-reported payments are separate from patient cash receipts. No
        funds are collected, moved, or refunded.
      </p>
      {error && (
        <p className="error claim-error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      {r.status === "EXCEPTION" && (
        <section className="card padded">
          <h2>Source exception · posting blocked</h2>
          <p className="claim-error">{r.exceptionReason}</p>
          {r.duplicateOfId && (
            <Link href={`/remittances/${r.duplicateOfId}`}>Compare original report</Link>
          )}
          <p>
            Retain or dismiss this source with a reason. A corrected source needs its own reference;
            source amounts cannot be edited here.
          </p>
        </section>
      )}
      {totals && (
        <section className="card padded">
          <h2>Payer-reported amounts</h2>
          <div className="billing-metrics">
            <div>
              <span>Billed charges</span>
              <strong>{money(totals.billedMinor)}</strong>
            </div>
            <div>
              <span>Allowed amount</span>
              <strong>
                {totals.allowedMinor === null ? "Unknown" : money(totals.allowedMinor)}
              </strong>
            </div>
            <div>
              <span>Payer-reported payment</span>
              <strong>{money(totals.paidMinor)}</strong>
            </div>
            <div>
              <span>Contractual adjustment</span>
              <strong>{money(totals.adjustmentMinor)}</strong>
            </div>
            <div>
              <span>Patient responsibility</span>
              <strong>{money(totals.patientMinor)}</strong>
            </div>
            <div>
              <span>Unresolved / denied</span>
              <strong>{money(totals.unresolvedMinor)}</strong>
            </div>
          </div>
          <p className="muted">
            Unresolved and denied amounts stay insurance pending. An unknown allowed amount remains
            unknown.
          </p>
          <p>
            Payer reference: {data!.paymentReference || "No reported payment"} · Report date{" "}
            {data!.reportedOn}
          </p>
        </section>
      )}
      {data && (
        <section className="card padded">
          <h2>Service adjudication</h2>
          {data.lines.map((l, i) => (
            <article className="remittance-service" key={`${l.invoiceLineId}-${i}`}>
              <div className="billing-row">
                <div>
                  <strong>
                    {w.services.find((s) => s.id === l.invoiceLineId)?.description ||
                      "Unmatched service"}
                  </strong>
                  <p>
                    {w.services.find((s) => s.id === l.invoiceLineId)?.serviceDate} ·{" "}
                    {l.outcome.toLowerCase()}
                  </p>
                </div>
                <strong>Billed {money(l.billedMinor)}</strong>
              </div>
              <div className="billing-table">
                <table>
                  <thead>
                    <tr>
                      <th>Allowed</th>
                      <th>Payment</th>
                      <th>Adjustment</th>
                      <th>Patient</th>
                      <th>Unresolved</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>{l.allowedMinor === null ? "Unknown" : money(l.allowedMinor)}</td>
                      <td>{money(l.paidMinor)}</td>
                      <td>{money(l.adjustmentMinor)}</td>
                      <td>{money(l.patientMinor)}</td>
                      <td>{money(l.unresolvedMinor)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              {l.adjustmentReason && <p>Adjustment reason: {l.adjustmentReason}</p>}
              {l.patientReason && <p>Patient responsibility reason: {l.patientReason}</p>}
              {l.denialReason && (
                <p className="notice">
                  Denial: {l.denialReason}. No patient charge will be inferred.
                </p>
              )}
            </article>
          ))}
        </section>
      )}
      {editable && (
        <section className="card padded">
          <h2>Review & posting preview</h2>
          {w.issues.length > 0 ? (
            <div className="notice">
              <strong>Posting is blocked</strong>
              <ul>
                {w.issues.map((issue, i) => (
                  <li key={i}>{issue}</li>
                ))}
              </ul>
            </div>
          ) : (
            <>
              <div className="billing-table">
                <table>
                  <thead>
                    <tr>
                      <th>Invoice balance</th>
                      <th>Before posting</th>
                      <th>After posting</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <th>Confirmed patient responsibility</th>
                      <td>{money(before.patientMinor)}</td>
                      <td>{money(before.patientMinor + patientDelta)}</td>
                    </tr>
                    <tr>
                      <th>Insurance pending</th>
                      <td>{money(before.insuranceMinor)}</td>
                      <td>{money(before.insuranceMinor + insuranceDelta)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p className="muted">
                Patient cash, existing payment allocations, and account credit are unchanged by this
                posting.
              </p>
              <form
                className="billing-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run("REVIEW", {
                    accountVersion: w.accountVersion,
                    sourceFingerprint: w.sourceFingerprint,
                    note,
                    reviewed: true,
                    patientConfirmed,
                  });
                }}
              >
                <fieldset disabled={pending}>
                  <label>
                    Review note
                    <textarea
                      minLength={3}
                      maxLength={1000}
                      required
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                    />
                  </label>
                  {!!totals?.patientMinor && (
                    <label className="billing-check">
                      <input
                        type="checkbox"
                        checked={patientConfirmed}
                        onChange={(e) => setPatientConfirmed(e.target.checked)}
                      />
                      I confirm the documented patient responsibility and its reason before
                      transferring it
                    </label>
                  )}
                  <label className="billing-check">
                    <input
                      type="checkbox"
                      checked={reviewed}
                      onChange={(e) => setReviewed(e.target.checked)}
                    />
                    I reviewed the claim match, payer source, service amounts, reasons, and balance
                    changes
                  </label>
                  <button className="button secondary" disabled={!reviewed}>
                    Mark remittance reviewed
                  </button>
                </fieldset>
              </form>
              {r.status === "REVIEWED" && (
                <fieldset disabled={pending || dirty}>
                  <p>
                    Reviewed by {r.reviewedSnapshot?.reviewedBy} · {r.reviewedSnapshot?.reviewedAt}
                  </p>
                  <label className="billing-check">
                    <input
                      type="checkbox"
                      checked={postConfirmed}
                      onChange={(e) => setPostConfirmed(e.target.checked)}
                    />
                    Post this reviewed remittance to the synthetic ledger
                  </label>
                  <button
                    className="button primary"
                    disabled={!postConfirmed}
                    onClick={() => void run("POST", { confirmed: true })}
                  >
                    Post remittance
                  </button>
                </fieldset>
              )}
            </>
          )}
        </section>
      )}
      {r.status === "POSTED" && (
        <section className="card padded">
          <h2>Posted adjudication</h2>
          <p>
            Review evidence and the original source are retained.{" "}
            {totals?.unresolvedMinor
              ? `${money(totals.unresolvedMinor)} remains insurance pending and needs follow-up.`
              : "This remittance has no unresolved amount."}
          </p>
          <Link href={`/patients/${w.patient.id}/billing`} className="button secondary">
            View ledger entries
          </Link>
        </section>
      )}
      {r.status === "REVERSED" && (
        <p className="notice">
          This posting was reversed. Original entries remain visible. A replacement report requires
          a new source reference and a fresh review.
        </p>
      )}
      {r.status === "DISMISSED" && <p className="notice">Dismissed: {r.dismissalReason}</p>}
      {admin && r.status === "POSTED" && (
        <details className="card padded">
          <summary>Reverse posted remittance</summary>
          <p>
            Restores the original insurance-pending charges and reverses this record’s patient
            responsibility. Unapply dependent patient payments first. This does not refund or
            recover money.
          </p>
          <form
            className="billing-form"
            onSubmit={(e) => {
              e.preventDefault();
              void run("REVERSE", { reason, confirmed: true });
            }}
          >
            <fieldset disabled={pending}>
              <label>
                Reversal reason
                <textarea
                  value={reason}
                  required
                  minLength={3}
                  maxLength={1000}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <label className="billing-check">
                <input type="checkbox" required />I reviewed the reversal and understand no funds
                are moved
              </label>
              <button className="button secondary">Reverse remittance posting</button>
            </fieldset>
          </form>
        </details>
      )}
      {["RECEIVED", "REVIEWED", "EXCEPTION"].includes(r.status) && (
        <details className="card padded">
          <summary>Dismiss without posting</summary>
          <form
            className="billing-form"
            onSubmit={(e) => {
              e.preventDefault();
              void run("DISMISS", { reason });
            }}
          >
            <fieldset disabled={pending}>
              <label>
                Dismissal reason
                <textarea
                  value={reason}
                  required
                  minLength={3}
                  maxLength={1000}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <button className="button secondary">Dismiss remittance</button>
            </fieldset>
          </form>
        </details>
      )}
      <details className="card padded">
        <summary>Remittance history</summary>
        {r.events.map((e) => (
          <div className="claim-event" key={e.id}>
            <p>
              <strong>{e.kind.toLowerCase().replaceAll("_", " ")}</strong> · {e.actorName} ·{" "}
              {new Date(e.createdAt).toLocaleString()}
            </p>
            <details>
              <summary>Preserved details</summary>
              <pre>{JSON.stringify(e.data, null, 2)}</pre>
            </details>
          </div>
        ))}
        {r.postings.map((p) => (
          <p key={p.id}>
            {p.direction.toLowerCase()} · {p.actorName} · {new Date(p.createdAt).toLocaleString()}
          </p>
        ))}
      </details>
    </div>
  );
}
