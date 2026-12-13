"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { ReadinessWorkspace } from "@/lib/readiness/service";
import { checklistLabels, outstanding, type ChecklistKey } from "@/lib/readiness/contract";
import { readinessAction } from "@/app/readiness-actions";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
export function VisitReadiness({ initial: w }: { initial: ReadinessWorkspace }) {
  const [items, setItems] = useState(w.items),
    [pending, setPending] = useState(false),
    [dirty, setDirty] = useState(false),
    [error, setError] = useState(""),
    [reviewed, setReviewed] = useState(false),
    [unresolvedAcknowledged, setUnresolved] = useState(false),
    [reason, setReason] = useState("");
  const request = useRef({ fingerprint: "", key: "" }),
    router = useRouter();
  useUnsavedPatientChanges(dirty);
  const accepted = w.row?.state === "ACCEPTED",
    waiting = w.row?.state === "READY",
    signed = w.encounter.status === "SIGNED",
    unresolved = outstanding(items),
    hasUnresolved = unresolved.length > 0 || w.tasks.length > 0;
  async function send(operation: "SAVE" | "SEND" | "ACCEPT" | "WITHDRAW" | "RETURN") {
    const input = {
      encounterId: w.encounter.id,
      version: w.row?.version || 0,
      sourceFingerprint: w.sourceFingerprint,
      reason,
      reviewed,
      unresolvedAcknowledged,
      operation,
      ...(["SAVE", "SEND"].includes(operation) ? { items } : {}),
    };
    if (reason.trim().length < 3) {
      setError("Record a preparation or handoff reason before continuing.");
      return;
    }
    const fingerprint = JSON.stringify(input);
    if (fingerprint !== request.current.fingerprint)
      request.current = { fingerprint, key: crypto.randomUUID() };
    setPending(true);
    setError("");
    try {
      const r = await readinessAction({ ...input, operationKey: request.current.key });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setDirty(false);
      router.replace(`/encounters/${w.encounter.id}/readiness?saved=yes`);
      router.refresh();
    } catch {
      setError("Connection unavailable. Retry unchanged details; your edits are retained.");
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="card padded">
      <h2>Preparation checklist</h2>
      <p className="muted">
        Record what you checked; checklist completion does not fill clinical findings. Save any
        chart edits before reviewing preparation.
      </p>
      {w.sourceChanged && (
        <p className="notice">
          Saved chart, patient information or linked work changed since the last preparation review.{" "}
          {signed
            ? "Signed preparation history remains read-only; the earlier handoff is preserved."
            : waiting
              ? "This waiting handoff needs recheck before acceptance."
              : accepted
                ? "The original acceptance remains in history; the provider can return the visit for further preparation."
                : "Recheck the items against the current saved record before sending."}
        </p>
      )}
      {w.row?.sentAt && (
        <p>
          Last sent by {w.row.sentByName} ·{" "}
          {new Date(w.row.sentAt).toLocaleString("en-US", { timeZone: w.timezone })}
        </p>
      )}
      {w.row?.acceptedAt && (
        <p>
          Accepted by {w.row.acceptedByName} ·{" "}
          {new Date(w.row.acceptedAt).toLocaleString("en-US", { timeZone: w.timezone })}
        </p>
      )}
      {["CANCELLED", "NO_SHOW"].includes(w.encounter.appointment?.status || "") && (
        <p className="notice">
          This appointment is cancelled. Sending and accepting a handoff are unavailable.
        </p>
      )}
      {!w.providerAvailable && (
        <p className="notice">
          The assigned optometrist is unavailable. Preparation can be saved, but sending and
          acceptance require an active assigned optometrist.
        </p>
      )}
      {accepted || signed ? (
        <dl className="readiness-summary">
          {Object.entries(checklistLabels).map(([key, label]) => {
            const v = items[key as ChecklistKey];
            return (
              <div key={key}>
                <dt>{label}</dt>
                <dd>
                  {
                    {
                      PENDING: "Pending",
                      DONE: "Checked / done",
                      DEFERRED: "Deferred",
                      NOT_NEEDED: "Not needed",
                    }[v.status]
                  }
                  {v.note && <p className="preserve">{v.note}</p>}
                </dd>
              </div>
            );
          })}
        </dl>
      ) : (
        <>
          <fieldset className="readiness-checklist" disabled={pending || signed || accepted}>
            {(Object.entries(checklistLabels) as [ChecklistKey, string][]).map(([key, label]) => (
              <div key={key} className="readiness-item">
                <label>
                  {label}
                  <select
                    aria-label={label}
                    value={items[key].status}
                    onChange={(e) => {
                      setDirty(true);
                      setReviewed(false);
                      setUnresolved(false);
                      setItems((s) => ({
                        ...s,
                        [key]: {
                          ...s[key],
                          status: e.target.value as (typeof s)[typeof key]["status"],
                        },
                      }));
                    }}
                  >
                    <option value="PENDING">Pending</option>
                    <option value="DONE">Checked / done</option>
                    <option value="DEFERRED">Deferred · explain</option>
                    <option value="NOT_NEEDED">Not needed · explain</option>
                  </select>
                </label>
                <label>
                  Preparation note
                  <textarea
                    aria-label={`${label} note`}
                    value={items[key].note}
                    maxLength={1000}
                    rows={2}
                    onChange={(e) => {
                      setDirty(true);
                      setReviewed(false);
                      setItems((s) => ({ ...s, [key]: { ...s[key], note: e.target.value } }));
                    }}
                  />
                </label>
              </div>
            ))}
          </fieldset>
        </>
      )}
      <div className="readiness-outstanding">
        <h3>Outstanding preparation</h3>
        {unresolved.length ? (
          <ul>
            {unresolved.map((key) => (
              <li key={key}>
                {checklistLabels[key]} · {items[key].status.toLowerCase()}
                {items[key].note ? ` · ${items[key].note}` : ""}
              </li>
            ))}
          </ul>
        ) : (
          <p>No pending or deferred checklist items.</p>
        )}
        <h3>Open linked clinical tasks · {w.tasks.length}</h3>
        {w.tasks.map((t) => (
          <p key={t.id}>
            <Link href={`/work/${t.id}`}>{t.title}</Link> · {t.assigneeName || "Unassigned"} · Due{" "}
            {t.dueOn}
          </p>
        ))}
        <Link href="/imports">Review instrument inbox</Link>
      </div>
      {!signed && (!accepted || w.canAccept) && (
        <form
          className="billing-form"
          onChange={() => setDirty(true)}
          onSubmit={(e) => {
            e.preventDefault();
            void send("SAVE");
          }}
        >
          <fieldset disabled={pending}>
            <label>
              Preparation / handoff reason
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                required
                minLength={3}
                maxLength={1000}
                rows={2}
              />
            </label>
            {!accepted && (
              <label className="billing-check">
                <input
                  type="checkbox"
                  checked={reviewed}
                  onChange={(e) => setReviewed(e.target.checked)}
                />
                I reviewed the current patient, saved chart, checklist and outstanding work
              </label>
            )}
            {hasUnresolved && (
              <label className="billing-check">
                <input
                  type="checkbox"
                  checked={unresolvedAcknowledged}
                  onChange={(e) => setUnresolved(e.target.checked)}
                />
                I acknowledge the unresolved preparation and open linked tasks shown above
              </label>
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <div className="billing-actions">
              {!accepted && (
                <>
                  <button className="button secondary" type="submit">
                    Save preparation
                  </button>
                  <button
                    className="button primary"
                    type="button"
                    disabled={
                      !reviewed ||
                      items.identity.status !== "DONE" ||
                      (hasUnresolved && !unresolvedAcknowledged) ||
                      !w.providerAvailable ||
                      ["CANCELLED", "NO_SHOW"].includes(w.encounter.appointment?.status || "")
                    }
                    onClick={() => void send("SEND")}
                  >
                    Send to assigned provider
                  </button>
                </>
              )}
              {waiting && (
                <>
                  <button
                    className="button secondary"
                    type="button"
                    onClick={() => void send("WITHDRAW")}
                  >
                    Withdraw to preparation
                  </button>
                  {w.canAccept && (
                    <button
                      type="button"
                      className="button primary"
                      disabled={
                        JSON.stringify(items) !== JSON.stringify(w.items) ||
                        !reviewed ||
                        w.sourceChanged ||
                        (hasUnresolved && !unresolvedAcknowledged) ||
                        !w.providerAvailable ||
                        ["CANCELLED", "NO_SHOW"].includes(w.encounter.appointment?.status || "")
                      }
                      onClick={() => void send("ACCEPT")}
                    >
                      Accept handoff
                    </button>
                  )}
                </>
              )}
              {accepted && w.canAccept && (
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => void send("RETURN")}
                >
                  Return to preparation
                </button>
              )}
            </div>
          </fieldset>
        </form>
      )}
      {signed && <p>Preparation history is read-only because this chart is signed.</p>}
    </section>
  );
}
