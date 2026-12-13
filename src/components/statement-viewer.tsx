"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import { collectionsAction, refreshStatementAction } from "@/app/collections-actions";
import { money } from "@/lib/billing/contract";
import type { StatementDetail } from "@/lib/collections/contract";
import { PageHeading, Badge } from "./ui";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
export function StatementViewer({ initial }: { initial: StatementDetail }) {
  const [w, setW] = useState(initial),
    [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [reason, setReason] = useState("");
  const keys = useRef(new Map<string, string>()),
    s = w.statement,
    snapshot = w.snapshot;
  useUnsavedPatientChanges(!!reason);
  async function run(operation: string, extra: Record<string, unknown>) {
    setPending(true);
    setError("");
    setMessage("");
    const input = { patientId: snapshot.patient.id, ...extra },
      fp = JSON.stringify({ operation, input });
    if (!keys.current.has(fp)) keys.current.set(fp, crypto.randomUUID());
    try {
      const r = await collectionsAction(operation, {
        ...input,
        operationKey: keys.current.get(fp),
      });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      const fresh = await refreshStatementAction(s.id);
      if (fresh.ok) setW(fresh.data);
      else {
        setError(
          `Operation completed. Refresh this statement to see its current status: ${fresh.error}`,
        );
        return;
      }
      setReason("");
      if (operation === "PREPARE") keys.current.delete(fp);
      setMessage(
        operation === "VOID"
          ? "Statement voided. The original PDF remains preserved."
          : operation === "PREPARE"
            ? "Notification preview prepared. No message was sent."
            : "Delivery status checked through the local simulator. Review its status below; nothing was sent externally.",
      );
    } catch {
      setError(
        "Connection unavailable. Retry unchanged details to safely complete this operation.",
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="billing-stack collections-workspace">
      <PageHeading
        eyebrow={`${snapshot.patient.mrn} · STATEMENT`}
        title={s.number}
        description={`${snapshot.patient.firstName} ${snapshot.patient.lastName} · Snapshot as of ${snapshot.day}`}
        action={
          <a
            href={`/api/statements/${s.id}/pdf`}
            target="_blank"
            rel="noreferrer"
            className="button primary"
          >
            Open original PDF / print
          </a>
        }
      />
      <div className="billing-actions">
        <Link href={`/patients/${snapshot.patient.id}/checkout`}>← Checkout & statements</Link>
        <Link href={`/patients/${snapshot.patient.id}/billing`}>Current ledger</Link>
        <a href={`/api/statements/${s.id}`}>Preserved statement source</a>
        <Badge status={s.status} />
      </div>
      {w.stale && (
        <p className="notice">
          The account or collection controls changed after this snapshot, or a new clinic day began.
          Issue a fresh statement before preparing a notification.
        </p>
      )}
      {s.status === "VOID" && (
        <p className="notice">
          Voided: {s.voidReason}. The original snapshot and PDF remain in history.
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
      <section className="card padded">
        <h2>Original statement request</h2>
        <div className="billing-metrics">
          <div>
            <span>Additional payment requested</span>
            <strong>{money(snapshot.summary.requestedMinor)}</strong>
          </div>
          <div>
            <span>Confirmed patient balances</span>
            <strong>{money(snapshot.summary.patientMinor)}</strong>
          </div>
          <div>
            <span>Available credit</span>
            <strong>{money(snapshot.summary.creditMinor)}</strong>
          </div>
          <div>
            <span>Insurance pending · excluded</span>
            <strong>{money(snapshot.summary.insuranceMinor)}</strong>
          </div>
          <div>
            <span>Disputed / on hold</span>
            <strong>{money(snapshot.summary.heldMinor)}</strong>
          </div>
          <div>
            <span>Deferred by arrangement</span>
            <strong>{money(snapshot.summary.deferredMinor)}</strong>
          </div>
        </div>
        <p>
          Credit offsets {money(snapshot.summary.creditOffsetMinor)} of this request without
          automatically allocating it. Later activity appears in the current ledger.
        </p>
        <p>{snapshot.note}</p>
      </section>
      <section className="card padded">
        <h2>Itemized invoices</h2>
        {snapshot.invoices.map((i) => (
          <details key={i.id}>
            <summary>
              {i.number} · {i.status.toLowerCase()} · Patient {money(i.patientMinor)} · Insurance
              pending {money(i.insuranceMinor)}
            </summary>
            {i.services.map((l, n) => (
              <p key={n}>
                {l.date} · {l.description} · {l.units} units · Billed {money(l.amountMinor)}
              </p>
            ))}
            <p>
              On hold {money(i.heldMinor)} · Deferred {money(i.deferredMinor)}
            </p>
          </details>
        ))}
      </section>
      <section className="card padded">
        <h2>Statement notification preview</h2>
        <p>
          Local email/SMS simulation only. Previews contain no patient name, service details,
          diagnosis, balance, attachment, or portal link. Consent and current contact details are
          rechecked at preparation and simulation.
        </p>
        <Link href={`/patients/${snapshot.patient.id}/checkout`}>
          Manage billing notification preferences
        </Link>
        <div className="billing-actions">
          {["EMAIL", "SMS"].map((channel) => (
            <button
              key={channel}
              className="button secondary"
              disabled={pending || w.stale || s.status !== "ISSUED"}
              onClick={() => void run("PREPARE", { statementId: s.id, channel, confirmed: true })}
            >
              Prepare {channel.toLowerCase()} preview
            </button>
          ))}
        </div>
        {w.deliveries.map((d) => (
          <article key={d.id} className="statement-delivery">
            <div className="billing-row">
              <div>
                <strong>
                  {d.channel.toLowerCase()} · {d.recipientMasked}
                </strong>
                <p>
                  {d.actorName} · {new Date(d.createdAt).toLocaleString()}
                </p>
              </div>
              <Badge status={d.status} />
            </div>
            <p>{d.body}</p>
            {d.reason && <p className="notice">Blocked: {d.reason}</p>}
            {d.status === "PREPARED" && (
              <button
                className="button secondary"
                disabled={pending}
                onClick={() => void run("SIMULATE", { deliveryId: d.id, confirmed: true })}
              >
                Run local delivery simulation
              </button>
            )}
            {d.status === "SIMULATED" && (
              <p className="muted">
                Simulated only; no external delivery occurred. Reference {d.providerReference}
              </p>
            )}
          </article>
        ))}
      </section>
      {s.status === "ISSUED" && (
        <details className="card padded">
          <summary>Void statement</summary>
          <form
            className="billing-form"
            onSubmit={(e) => {
              e.preventDefault();
              void run("VOID", { statementId: s.id, version: s.version, reason });
            }}
          >
            <fieldset disabled={pending}>
              <label>
                Reason for voiding
                <textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  required
                  minLength={3}
                  maxLength={1000}
                />
              </label>
              <label className="billing-check">
                <input type="checkbox" required />
                Void this statement while preserving its original PDF and history
              </label>
              <button className="button secondary">Void statement</button>
            </fieldset>
          </form>
        </details>
      )}
      <details className="card padded">
        <summary>Statement & delivery history</summary>
        {w.events.map((e) => (
          <article className="claim-event" key={e.id}>
            <p>
              <strong>{e.kind.replaceAll("_", " ").toLowerCase()}</strong> · {e.actorName} ·{" "}
              {new Date(e.createdAt).toLocaleString()}
            </p>
            <details>
              <summary>Preserved details</summary>
              <pre>{JSON.stringify(e.data, null, 2)}</pre>
            </details>
          </article>
        ))}
      </details>
    </div>
  );
}
