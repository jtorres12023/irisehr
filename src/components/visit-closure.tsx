"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { closureAction } from "@/app/visit-actions";
import { closureLabels, type ClosureItems } from "@/lib/visits/contract";
import type { ClosureWorkspace } from "@/lib/visits/service";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
export function VisitClosure({ initial: w }: { initial: ClosureWorkspace }) {
  const [items, setItems] = useState(w.items),
    [reason, setReason] = useState(""),
    [reviewed, setReviewed] = useState(false),
    [ack, setAck] = useState(false),
    [dirty, setDirty] = useState(false),
    [pending, setPending] = useState(false),
    [error, setError] = useState("");
  const request = useRef({ fingerprint: "", key: "" }),
    router = useRouter();
  useUnsavedPatientChanges(dirty);
  const closed = w.row?.state === "CLOSED",
    unfinished =
      Object.values(items).some((i) => i.status === "PENDING") ||
      w.summary.unsignedChart ||
      w.summary.openClinicalTasks > 0 ||
      w.summary.openOperationalTasks > 0 ||
      w.summary.unreleasedPrescriptions > 0;
  async function run(operation: "SAVE" | "CLOSE" | "REOPEN") {
    if (reason.trim().length < 3) {
      setError("Record a checkout reason before continuing.");
      return;
    }
    const input = {
        encounterId: w.encounterId,
        version: w.row?.version || 0,
        sourceFingerprint: w.sourceFingerprint,
        items,
        reason,
        reviewed,
        unresolvedAcknowledged: ack,
        operation,
      },
      fingerprint = JSON.stringify(input);
    if (request.current.fingerprint !== fingerprint)
      request.current = { fingerprint, key: crypto.randomUUID() };
    setPending(true);
    setError("");
    try {
      const r = await closureAction({ ...input, operationKey: request.current.key });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setDirty(false);
      router.replace(`/encounters/${w.encounterId}/closure?saved=yes`);
      router.refresh();
    } catch {
      setError("Connection unavailable. Retry unchanged details; your edits are retained.");
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="card padded">
      <h2>Checkout checklist</h2>
      <p>
        Keep notes operational. Completing checkout records departure; it does not sign
        documentation, resolve tasks, issue prescriptions or collect money.
      </p>
      {w.changed && (
        <p className="notice">
          Source information changed since the last checkout review. Earlier closure evidence is
          preserved; review the current outstanding work below.
        </p>
      )}
      {w.row?.closedAt && (
        <p>
          Checkout completed by {w.row.closedByName} ·{" "}
          {new Date(w.row.closedAt).toLocaleString("en-US", { timeZone: w.timezone })}
        </p>
      )}
      <dl className="readiness-summary">
        <div>
          <dt>Documentation outstanding</dt>
          <dd>
            {w.summary.unsignedChart
              ? "Yes · assigned provider must finish documentation"
              : "No unsigned chart"}
          </dd>
        </div>
        <div>
          <dt>Open clinical / operational tasks</dt>
          <dd>
            {w.summary.openClinicalTasks} / {w.summary.openOperationalTasks}
          </dd>
        </div>
        <div>
          <dt>Prescriptions without recorded release</dt>
          <dd>{w.summary.unreleasedPrescriptions}</dd>
        </div>
      </dl>
      {closed || !w.canManage ? (
        <dl className="readiness-summary">
          {Object.entries(closureLabels).map(([key, label]) => {
            const v = items[key as keyof ClosureItems];
            return (
              <div key={key}>
                <dt>{label}</dt>
                <dd>
                  {{ PENDING: "Pending", DONE: "Addressed", NOT_NEEDED: "Not needed" }[v.status]}
                  {v.note && <p className="preserve">{v.note}</p>}
                </dd>
              </div>
            );
          })}
        </dl>
      ) : (
        <>
          <fieldset className="readiness-checklist" disabled={!w.canManage || closed || pending}>
            {Object.entries(closureLabels).map(([k, label]) => {
              const key = k as keyof ClosureItems;
              return (
                <div className="readiness-item" key={key}>
                  <label>
                    {label}
                    <select
                      aria-label={label}
                      value={items[key].status}
                      onChange={(e) => {
                        setItems((s) => ({
                          ...s,
                          [key]: {
                            ...s[key],
                            status: e.target.value as ClosureItems[typeof key]["status"],
                          },
                        }));
                        setDirty(true);
                        setReviewed(false);
                        setAck(false);
                      }}
                    >
                      <option value="PENDING">Pending</option>
                      <option value="DONE">Addressed</option>
                      <option value="NOT_NEEDED">Not needed · explain</option>
                    </select>
                  </label>
                  <label>
                    Operational checkout note
                    <textarea
                      aria-label={`${label} note`}
                      value={items[key].note}
                      rows={2}
                      maxLength={1000}
                      onChange={(e) => {
                        setItems((s) => ({ ...s, [key]: { ...s[key], note: e.target.value } }));
                        setDirty(true);
                        setReviewed(false);
                        setAck(false);
                      }}
                    />
                  </label>
                </div>
              );
            })}
          </fieldset>
        </>
      )}
      {w.canManage && (
        <form
          className="billing-form"
          onChange={() => setDirty(true)}
          onSubmit={(e) => {
            e.preventDefault();
            void run("SAVE");
          }}
        >
          <fieldset disabled={pending}>
            <label>
              Checkout reason
              <textarea
                aria-label="Checkout reason"
                required
                minLength={3}
                maxLength={1000}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            {!closed && (
              <>
                <label className="billing-check">
                  <input
                    type="checkbox"
                    checked={reviewed}
                    onChange={(e) => setReviewed(e.target.checked)}
                  />
                  I reviewed checkout and the outstanding work summary
                </label>
                {unfinished && (
                  <label className="billing-check">
                    <input
                      type="checkbox"
                      checked={ack}
                      onChange={(e) => setAck(e.target.checked)}
                    />
                    I acknowledge unfinished checklist items, documentation, tasks and prescription
                    handoffs remain
                  </label>
                )}
              </>
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <div className="billing-actions">
              {closed ? (
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => void run("REOPEN")}
                >
                  Reopen checkout
                </button>
              ) : (
                <>
                  <button className="button secondary">Save checkout progress</button>
                  <button
                    type="button"
                    className="button primary"
                    disabled={!reviewed || (unfinished && !ack)}
                    onClick={() => void run("CLOSE")}
                  >
                    Complete visit checkout
                  </button>
                </>
              )}
            </div>
          </fieldset>
        </form>
      )}
    </section>
  );
}
