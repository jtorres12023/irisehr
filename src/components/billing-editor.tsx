"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { billingAction } from "@/app/billing-actions";
import {
  money,
  responsibilities,
  responsibilityLabels,
  type InvoiceWorkspace,
} from "@/lib/billing/contract";
import { ClaimStarter } from "./claim-workspace";
import { PageHeading, Badge } from "./ui";
import { SchedulingPatientPicker } from "./scheduling-patient-picker";
import type { SchedulingPatient } from "@/lib/scheduling/calendar";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
export function StartInvoice({
  patientId,
  encounterId,
}: {
  patientId: string;
  encounterId?: string;
}) {
  const router = useRouter(),
    key = useRef<string | null>(null),
    [pending, setPending] = useState(false),
    [error, setError] = useState("");
  return (
    <div>
      <button
        className="button secondary"
        disabled={pending}
        onClick={async () => {
          key.current ||= crypto.randomUUID();
          setPending(true);
          setError("");
          try {
            const r = await billingAction("CREATE", {
              patientId,
              encounterId,
              createKey: key.current,
            });
            if (!r.ok) setError(r.error);
            else router.push(`/billing/invoices/${r.id}`);
          } catch {
            setError("Connection unavailable. Retry to open this invoice.");
          } finally {
            setPending(false);
          }
        }}
      >
        {pending ? "Opening…" : "Review charges"}
      </button>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  );
}
export function NewInvoice({ initial }: { initial: SchedulingPatient | null }) {
  const [patient, setPatient] = useState(initial);
  return (
    <section className="card padded">
      <SchedulingPatientPicker patient={patient} onSelect={setPatient} />
      {patient && <StartInvoice key={patient.id} patientId={patient.id} />}
    </section>
  );
}
type EditableLine = {
  id: string;
  serviceId: string;
  serviceDate: string;
  providerId: string;
  units: number;
  procedureCode: string;
  modifiers: string;
  responsibility: (typeof responsibilities)[number];
};
export function InvoiceEditor({
  initial,
  adjust,
  today,
}: {
  initial: InvoiceWorkspace;
  adjust: boolean;
  today: string;
}) {
  const [w, setW] = useState(initial),
    [schedule, setSchedule] = useState(initial.invoice.data.feeScheduleId),
    [lines, setLines] = useState<EditableLine[]>(
      initial.invoice.data.lines.map(
        ({
          id,
          serviceId,
          serviceDate,
          providerId,
          units,
          procedureCode,
          modifiers,
          responsibility,
        }) => ({
          id,
          serviceId,
          serviceDate,
          providerId,
          units,
          procedureCode,
          modifiers,
          responsibility,
        }),
      ),
    ),
    [notes, setNotes] = useState(initial.invoice.data.notes),
    [basis, setBasis] = useState(initial.invoice.data.responsibilityNote),
    [reprice, setReprice] = useState(false),
    [reviewed, setReviewed] = useState(false),
    [confirmed, setConfirmed] = useState(false),
    [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const keys = useRef(new Map<string, string>()),
    invoice = w.invoice,
    patient = w.account.patient,
    editable = ["DRAFT", "REVIEWED"].includes(invoice.status);
  const draft = { feeScheduleId: schedule, lines, notes, responsibilityNote: basis, reprice };
  const original = {
    feeScheduleId: invoice.data.feeScheduleId,
    lines: invoice.data.lines.map(
      ({
        id,
        serviceId,
        serviceDate,
        providerId,
        units,
        procedureCode,
        modifiers,
        responsibility,
      }) => ({
        id,
        serviceId,
        serviceDate,
        providerId,
        units,
        procedureCode,
        modifiers,
        responsibility,
      }),
    ),
    notes: invoice.data.notes,
    responsibilityNote: invoice.data.responsibilityNote,
    reprice: false,
  };
  const dirty = editable && JSON.stringify(draft) !== JSON.stringify(original);
  useUnsavedPatientChanges(dirty);
  async function run(operation: string, extra: Record<string, unknown> = {}) {
    setPending(true);
    setError("");
    setMessage("");
    const base = {
      patientId: patient.id,
      invoiceId: invoice.id,
      version: invoice.version,
      ...extra,
    };
    let input: Record<string, unknown> = base;
    if (["ISSUE", "VOID"].includes(operation)) {
      input = { ...base, accountVersion: patient.billingVersion };
      const fingerprint = JSON.stringify({ operation, input });
      if (!keys.current.has(fingerprint)) keys.current.set(fingerprint, crypto.randomUUID());
      input.operationKey = keys.current.get(fingerprint);
    }
    try {
      const r = await billingAction(operation, input);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      if (r.workspace) {
        setW(r.workspace);
        setSchedule(r.workspace.invoice.data.feeScheduleId);
        setLines(
          r.workspace.invoice.data.lines.map(
            ({
              id,
              serviceId,
              serviceDate,
              providerId,
              units,
              procedureCode,
              modifiers,
              responsibility,
            }) => ({
              id,
              serviceId,
              serviceDate,
              providerId,
              units,
              procedureCode,
              modifiers,
              responsibility,
            }),
          ),
        );
        setReprice(false);
        setReviewed(false);
        setConfirmed(false);
        setMessage(
          operation === "SAVE"
            ? "Draft saved. Review the saved amounts before issuing."
            : operation === "REVIEW"
              ? "Review recorded. Confirm below to issue the invoice."
              : operation === "VOID"
                ? "Invoice voided. Payments remain in the account as credit."
                : "Invoice issued. Charges have been posted to the ledger.",
        );
      }
    } catch {
      setError("Connection unavailable. Your entries remain here. Retry when connected.");
    } finally {
      setPending(false);
    }
  }
  function update(id: string, change: Partial<EditableLine>) {
    setReviewed(false);
    setConfirmed(false);
    setLines((rows) => rows.map((l) => (l.id === id ? { ...l, ...change } : l)));
  }
  const totals = invoice.data.lines.reduce(
    (a, l) => ({
      ...a,
      total: a.total + l.amountMinor,
      patient: a.patient + (l.responsibility === "PATIENT" ? l.amountMinor : 0),
      insurance: a.insurance + (l.responsibility === "INSURANCE_PENDING" ? l.amountMinor : 0),
    }),
    { total: 0, patient: 0, insurance: 0 },
  );
  return (
    <div className="billing-stack">
      <PageHeading
        eyebrow={`${patient.mrn} · DOB ${patient.dateOfBirth}`}
        title={invoice.number || "Charge review"}
        description={`${patient.firstName} ${patient.lastName}`}
        action={
          <Link href={`/patients/${patient.id}/billing`} className="button secondary">
            Patient account
          </Link>
        }
      />
      <div className="billing-actions">
        <Link href="/billing">← Billing</Link>
        <Badge status={invoice.status} />
        {invoice.number && (
          <a href={`/api/billing/invoice/${invoice.id}/pdf`} target="_blank" rel="noreferrer">
            Original invoice PDF
          </a>
        )}
      </div>
      {invoice.status === "ISSUED" &&
        invoice.data.lines.some(
          (l) => l.responsibility === "INSURANCE_PENDING" && l.amountMinor > 0,
        ) && (
          <section className="card padded">
            <div className="billing-row">
              <div>
                <h2>Insurance claim</h2>
                <p>
                  Prepare a reviewed claim for insurance-pending services using the local simulator.
                </p>
              </div>
              <ClaimStarter invoiceId={invoice.id} />
            </div>
          </section>
        )}
      {invoice.status === "VOID" && (
        <p className="notice">
          Voided: {invoice.voidReason}. The original invoice is retained for history.
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      {invoice.data.source && (
        <details className="card padded">
          <summary>Signed visit handoff · {invoice.data.source.serviceDate}</summary>
          <p>Provider: {invoice.data.source.providerName}</p>
          <p>Procedure text: {invoice.data.source.procedureText || "Not recorded"}</p>
          <p>Diagnosis text: {invoice.data.source.diagnosisText || "Not recorded"}</p>
          <p className="muted">
            Documented text is a reference. Verify services, codes, and responsibility before
            issuing.
          </p>
        </details>
      )}
      {editable ? (
        <form
          className="card padded billing-form"
          onSubmit={(e) => {
            e.preventDefault();
            void run("SAVE", draft);
          }}
        >
          <fieldset disabled={pending}>
            <div className="billing-row">
              <h2>Charge lines</h2>
              <Link href="/billing/catalog">Services & fees</Link>
            </div>
            <label>
              Fee schedule
              <select
                aria-label="Fee schedule"
                required
                value={schedule}
                onChange={(e) => setSchedule(e.target.value)}
              >
                <option value="">Choose a schedule</option>
                {w.catalog.schedules
                  .filter((s) => s.active)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </select>
            </label>
            {!w.catalog.services.length && (
              <p className="notice">
                An administrator must configure services and date-effective prices before charges
                can be saved.
              </p>
            )}
            {lines.map((l, index) => {
              const saved = invoice.data.lines.find((s) => s.id === l.id);
              return (
                <div className="billing-charge" key={l.id}>
                  <div className="billing-row">
                    <strong>
                      Service {index + 1}
                      {saved
                        ? ` · saved ${money(saved.amountMinor)}`
                        : " · price calculated on save"}
                    </strong>
                    <button
                      type="button"
                      className="button secondary small"
                      onClick={() => setLines((rows) => rows.filter((r) => r.id !== l.id))}
                    >
                      Remove service {index + 1}
                    </button>
                  </div>
                  <div className="billing-fields">
                    <label>
                      Service
                      <select
                        aria-label="Service"
                        required
                        value={l.serviceId}
                        onChange={(e) =>
                          update(l.id, {
                            serviceId: e.target.value,
                            procedureCode:
                              w.catalog.services.find((s) => s.id === e.target.value)
                                ?.procedureCode || "",
                          })
                        }
                      >
                        <option value="">Choose service</option>
                        {w.catalog.services
                          .filter((s) => s.active || s.id === l.serviceId)
                          .map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.code} · {s.name}
                              {!s.active ? " (inactive)" : ""}
                            </option>
                          ))}
                      </select>
                    </label>
                    <label>
                      Date of service
                      <input
                        type="date"
                        required
                        value={l.serviceDate}
                        max={today}
                        onChange={(e) => update(l.id, { serviceDate: e.target.value })}
                      />
                    </label>
                    <label>
                      Provider
                      <select
                        aria-label="Provider"
                        required
                        value={l.providerId}
                        onChange={(e) => update(l.id, { providerId: e.target.value })}
                      >
                        <option value="">Choose provider</option>
                        {w.providers.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Units
                      <input
                        type="number"
                        min={1}
                        max={999}
                        step={1}
                        required
                        value={l.units || ""}
                        onChange={(e) => update(l.id, { units: Number(e.target.value) })}
                      />
                    </label>
                    <label>
                      Procedure code
                      <input
                        value={l.procedureCode}
                        maxLength={30}
                        onChange={(e) => update(l.id, { procedureCode: e.target.value })}
                      />
                    </label>
                    <label>
                      Modifiers
                      <input
                        value={l.modifiers}
                        maxLength={40}
                        onChange={(e) => update(l.id, { modifiers: e.target.value })}
                      />
                    </label>
                    <label className="billing-wide">
                      Responsibility
                      <select
                        aria-label="Responsibility"
                        value={l.responsibility}
                        onChange={(e) =>
                          update(l.id, {
                            responsibility: e.target.value as EditableLine["responsibility"],
                          })
                        }
                      >
                        {responsibilities.map((r) => (
                          <option key={r} value={r}>
                            {responsibilityLabels[r]}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </div>
              );
            })}
            <button
              type="button"
              className="button secondary"
              disabled={lines.length >= 50}
              onClick={() =>
                setLines((rows) => [
                  ...rows,
                  {
                    id: crypto.randomUUID(),
                    serviceId: "",
                    serviceDate: invoice.data.source?.serviceDate || today,
                    providerId: invoice.data.source?.providerId || w.providers[0]?.id || "",
                    units: 1,
                    procedureCode: "",
                    modifiers: "",
                    responsibility: "UNASSIGNED",
                  },
                ])
              }
            >
              Add charge line
            </button>
            <label>
              Responsibility basis
              <textarea
                value={basis}
                maxLength={1000}
                onChange={(e) => setBasis(e.target.value)}
                placeholder="Document why these amounts are patient responsibility or insurance pending."
              />
            </label>
            <label>
              Invoice notes
              <textarea value={notes} maxLength={3000} onChange={(e) => setNotes(e.target.value)} />
            </label>
            <label className="billing-check">
              <input
                type="checkbox"
                checked={reprice}
                onChange={(e) => setReprice(e.target.checked)}
              />
              Refresh all prices from the current fee schedule on save
            </label>
            <p className="muted">
              Saved prices are retained unless the service, date, or schedule changes, or refresh is
              selected. Saving resets the review.
            </p>
            <button className="button primary" disabled={!lines.length}>
              {pending ? "Saving…" : "Save charge draft"}
            </button>
            {dirty && (
              <span className="muted"> Unsaved changes · totals below reflect the saved draft</span>
            )}
          </fieldset>
        </form>
      ) : (
        <section className="card padded">
          <h2>Original services</h2>
          {invoice.data.lines.map((l) => (
            <div className="billing-row" key={l.id}>
              <div>
                <strong>{l.description}</strong>
                <p>
                  {l.serviceDate} · {l.providerName} · {l.procedureCode || "No procedure code"}{" "}
                  {l.modifiers}
                </p>
                <p>{responsibilityLabels[l.responsibility]}</p>
              </div>
              <strong>
                {l.units} × {money(l.unitPriceMinor)} = {money(l.amountMinor)}
              </strong>
            </div>
          ))}
          <p>Responsibility basis: {invoice.data.responsibilityNote}</p>
          <p>{invoice.data.notes}</p>
        </section>
      )}
      <section className="card padded">
        <h2>{editable ? "Saved charge totals" : "Original charge totals"}</h2>
        <div className="billing-metrics">
          <div>
            <span>Patient-assigned charges</span>
            <strong>{money(totals.patient)}</strong>
          </div>
          <div>
            <span>Insurance pending</span>
            <strong>{money(totals.insurance)}</strong>
          </div>
          <div>
            <span>All recorded charges</span>
            <strong>{money(totals.total)}</strong>
          </div>
        </div>
        <p className="muted">
          Insurance pending is not a confirmed patient balance. Current balances and payments appear
          in the patient account.
        </p>
        {editable && (
          <fieldset disabled={pending || dirty || !lines.length}>
            <label className="billing-check">
              <input
                type="checkbox"
                checked={reviewed}
                onChange={(e) => setReviewed(e.target.checked)}
              />
              I reviewed the patient, services, codes, fees, provider, dates, and responsibility
              basis.
            </label>
            <button
              className="button secondary"
              disabled={!reviewed}
              onClick={() => void run("REVIEW", { reviewed: true })}
            >
              Mark reviewed
            </button>
            {invoice.status === "REVIEWED" && (
              <div className="billing-issue">
                <p>
                  Reviewed by {invoice.reviewedBy}. Issuing preserves this invoice and posts its
                  charges.
                </p>
                <label className="billing-check">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                  />
                  Issue these saved charges to the patient account
                </label>
                <button
                  className="button primary"
                  disabled={!confirmed}
                  onClick={() => void run("ISSUE", { confirmed: true })}
                >
                  Issue invoice
                </button>
              </div>
            )}
          </fieldset>
        )}
      </section>
      {(editable || (invoice.status === "ISSUED" && adjust)) && (
        <details className="card padded">
          <summary>Void {editable ? "draft" : "invoice"}</summary>
          <p>
            Voiding retains the original record. Applied payments become account credit. No funds
            are refunded.
          </p>
          <form
            className="billing-form"
            onSubmit={(e) => {
              e.preventDefault();
              void run("VOID", { reason: new FormData(e.currentTarget).get("reason") });
            }}
          >
            <fieldset disabled={pending || dirty}>
              <label>
                Reason
                <textarea name="reason" required minLength={3} maxLength={1000} />
              </label>
              <label className="billing-check">
                <input type="checkbox" required />I have reviewed the effect of voiding this invoice
              </label>
              <button className="button secondary">Void invoice</button>
            </fieldset>
          </form>
        </details>
      )}
      <details className="card padded">
        <summary>Invoice history</summary>
        {invoice.events.map((e) => (
          <p key={e.id}>
            {e.kind.replaceAll("_", " ").toLowerCase()} · {e.actorName} ·{" "}
            {new Date(e.createdAt).toLocaleString()}
          </p>
        ))}
      </details>
    </div>
  );
}
