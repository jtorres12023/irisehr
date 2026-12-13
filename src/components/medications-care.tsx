"use client";
import Link from "next/link";
import { clinicalFieldLabels as fieldLabels } from "@/lib/longitudinal/contract";
import { useState, useRef, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { LongitudinalWorkspace as W } from "@/lib/longitudinal/service";
import { eyeLabels } from "@/lib/problems/contract";
import { longitudinalAction } from "@/app/longitudinal-actions";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
const words = (s: string) => s.toLowerCase().replaceAll("_", " ");
export function MedicationsCare({ w }: { w: W }) {
  const router = useRouter(),
    [busy, start] = useTransition(),
    [dirty, setDirty] = useState(false),
    [error, setError] = useState(""),
    [mode, setMode] = useState<"MEDICATION" | "CARE_PLAN" | "RECONCILE" | "">(""),
    [recordId, setRecord] = useState(""),
    [sourceKey, setSource] = useState("MANUAL"),
    [taskMode, setTaskMode] = useState("NONE"),
    [status, setStatus] = useState("ACTIVE"),
    [nonce, setNonce] = useState(0),
    retry = useRef<{ fp: string; key: string } | null>(null);
  useUnsavedPatientChanges(dirty);
  const selected = w.current.find((r) => r.recordId === recordId),
    payload = selected?.payload,
    task = selected?.workTaskId ? w.tasks.find((t) => t.id === selected.workTaskId) : null;
  const currentMeds = w.medications.filter((r) => ["ACTIVE", "ON_HOLD"].includes(r.payload.status)),
    oldMeds = w.medications.filter((r) => !["ACTIVE", "ON_HOLD"].includes(r.payload.status));
  const source = w.sources.find((s) => s.encounterId + ":" + s.field === sourceKey),
    sources = w.sources.filter((s) => s.field === (mode === "MEDICATION" ? "MEDICATIONS" : "PLAN"));
  function open(next: typeof mode, id = "") {
    if (dirty && !confirm("Discard unsaved medication or care-plan edits?")) return;
    const row = w.current.find((r) => r.recordId === id);
    setMode(next);
    setRecord(id);
    setSource("MANUAL");
    setTaskMode(row?.workTaskId ? "KEEP" : "NONE");
    setStatus(row?.payload.status || "ACTIVE");
    setNonce((n) => n + 1);
    setDirty(false);
    setError("");
  }
  async function save(kind: "SAVE" | "RECONCILE", data: Record<string, unknown>) {
    setError("");
    const fp = JSON.stringify({ kind, data });
    if (retry.current?.fp !== fp) retry.current = { fp, key: crypto.randomUUID() };
    try {
      const r = await longitudinalAction(kind, { ...data, operationKey: retry.current.key });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      retry.current = null;
      setDirty(false);
      setMode("");
      setRecord("");
      router.refresh();
    } catch {
      setError("Connection lost. Retry unchanged details or refresh to check the saved revision.");
    }
  }
  function details(r: W["current"][number]) {
    return (
      <article className="problem-entry" key={r.id}>
        <div className="billing-actions">
          <h3>{r.payload.kind === "MEDICATION" ? r.payload.name : r.payload.title}</h3>
          <span>{words(r.payload.status)}</span>
          {w.canEdit && r.payload.status !== "ENTERED_IN_ERROR" && (
            <button
              type="button"
              className="button secondary"
              onClick={() => open(r.kind as "MEDICATION" | "CARE_PLAN", r.recordId)}
            >
              Revise {r.payload.kind === "MEDICATION" ? "medication" : "care plan"}
            </button>
          )}
        </div>
        {r.payload.kind === "MEDICATION" ? (
          <p>
            {[r.payload.strength, r.payload.dose, r.payload.route, r.payload.frequency]
              .filter(Boolean)
              .join(" · ") || "Dose and administration details not documented"}{" "}
            · {eyeLabels[r.payload.eye]} · {words(r.payload.verification)} ·{" "}
            {words(r.payload.reportedBy)}
          </p>
        ) : (
          <>
            <p className="problem-note">{r.payload.description}</p>
            <p>
              Follow-up {r.payload.followUpOn || "not specified"} ·{" "}
              {r.payload.relatedProblemId ? "Linked problem" : "No problem link"}
            </p>
            {r.payload.relatedProblemId && (
              <p>
                {w.problems.find(
                  (p) =>
                    p.recordId === (r.payload as { relatedProblemId: string }).relatedProblemId,
                )?.label || "Problem unavailable"}
                {w.problems.find(
                  (p) =>
                    p.recordId === (r.payload as { relatedProblemId: string }).relatedProblemId,
                )?.status === "ENTERED_IN_ERROR" && " · review needed: problem entered in error"}
              </p>
            )}
          </>
        )}
        {r.workTaskId &&
          (() => {
            const t = w.tasks.find((t) => t.id === r.workTaskId),
              snap = r.taskSnapshot as {
                after?: { version: number };
                unchanged?: { version: number };
              },
              version = snap.after?.version || snap.unchanged?.version;
            return (
              <p>
                <Link href={`/work/${r.workTaskId}`}>Linked clinical task</Link> ·{" "}
                {t
                  ? `${words(t.status)} · due ${t.dueOn} · ${t.assigneeName || "unassigned"}`
                  : "unavailable"}{" "}
                · last plan choice {words(r.taskDisposition)}
                {t &&
                  version !== t.version &&
                  " · task changed since this plan revision; review before syncing"}
              </p>
            );
          })()}
        <p className="record-update-meta">
          v{r.version} · {r.actorName} · {r.createdAt} · {r.reason}
        </p>
        {r.sourceEncounterId ? (
          <Link href={`/encounters/${r.sourceEncounterId}`}>
            Original signed {words(r.sourceField)} source
          </Link>
        ) : (
          <p>Manual clinician documentation.</p>
        )}
        <details>
          <summary>Clinical revision history</summary>
          {w.revisions
            .filter((p) => p.recordId === r.recordId)
            .map((p) => (
              <section key={p.id}>
                <h4>
                  v{p.version} · {p.actorName} · {p.createdAt}
                </h4>
                <dl className="details-grid">
                  {Object.entries(p.payload)
                    .filter(([k]) => k !== "kind")
                    .map(([k, v]) => (
                      <div key={k}>
                        <dt>{fieldLabels[k] || k}</dt>
                        <dd className="problem-note">{String(v) || "Not documented"}</dd>
                      </div>
                    ))}
                </dl>
                <p>
                  {p.reason} · linked-work choice {words(p.taskDisposition)}
                </p>
              </section>
            ))}
          {r.sourceEncounterId && (
            <blockquote className="problem-note">
              {String((r.sourceSnapshot as { text?: string }).text || "")}
            </blockquote>
          )}
        </details>
      </article>
    );
  }
  return (
    <section className="card padded problem-workspace">
      <h2>Medications & care plans</h2>
      <p>
        Structured medication history records reported/current use. Prescriptions remain separate;
        no dose, diagnosis or follow-up interval is inferred.
      </p>
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      <h3>Medication reconciliation</h3>
      <p role="status">
        {!w.reconciliation
          ? "Medications not yet reconciled"
          : !w.reconciliationCurrent
            ? "Medication entries or the original narrative changed since reconciliation"
            : `${words(w.reconciliation.state)} · ${w.reconciliation.actorName} · ${w.reconciliation.createdAt}`}
      </p>
      <details>
        <summary>Original medication narrative · preserved</summary>
        <p className="problem-note">{w.legacyMedications || "No original narrative documented"}</p>
      </details>
      <h3>Current and on-hold medications · {currentMeds.length}</h3>
      {currentMeds.length ? (
        currentMeds.map(details)
      ) : (
        <p>
          {w.reconciliationCurrent && w.reconciliation?.state === "NO_CURRENT_MEDICATIONS"
            ? "Clinician confirmed no current medications."
            : "No structured current entries documented. This does not establish no current medications."}
        </p>
      )}
      {!!oldMeds.length && (
        <details>
          <summary>Stopped and entered-in-error medication history · {oldMeds.length}</summary>
          {oldMeds.map(details)}
        </details>
      )}
      <h3>Care plans · {w.plans.filter((p) => p.payload.status === "ACTIVE").length} active</h3>
      {w.canEdit && (
        <Link className="button secondary" href={`/patients/${w.patientId}/recalls`}>
          Release follow-up to scheduling
        </Link>
      )}
      {w.plans.filter((p) => p.payload.status === "ACTIVE").map(details)}
      {w.plans.some((p) => p.payload.status !== "ACTIVE") && (
        <details>
          <summary>Completed, cancelled and entered-in-error plans</summary>
          {w.plans.filter((p) => p.payload.status !== "ACTIVE").map(details)}
        </details>
      )}
      {w.canEdit && (
        <div className="billing-actions">
          <button className="button secondary" onClick={() => open("MEDICATION")}>
            Add medication history
          </button>
          <button className="button secondary" onClick={() => open("RECONCILE")}>
            Reconcile medications
          </button>
          <button className="button secondary" onClick={() => open("CARE_PLAN")}>
            Add care plan
          </button>
        </div>
      )}
      {w.canEdit && mode && (
        <section className="problem-entry" key={mode + recordId + nonce}>
          <h3>
            {mode === "RECONCILE"
              ? "Review medication evidence"
              : selected
                ? "Revise clinical entry"
                : mode === "MEDICATION"
                  ? "Document medication history"
                  : "Document care plan"}
          </h3>
          <form
            className="billing-form"
            onChange={() => setDirty(true)}
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget),
                str = (k: string) => String(f.get(k) || ""),
                common = {
                  patientId: w.patientId,
                  reason: str("reason"),
                  reviewed: f.get("reviewed") === "on",
                };
              if (mode === "RECONCILE") {
                start(() =>
                  save("RECONCILE", {
                    ...common,
                    state: str("reconciliation"),
                    basisFingerprint: w.basisFingerprint,
                    legacyAcknowledged: f.get("legacyAcknowledged") === "on",
                  }),
                );
                return;
              }
              const origin = {
                ...common,
                kind: mode,
                recordId: selected?.recordId || "",
                version: selected?.version || 0,
                sourceEncounterId: selected?.sourceEncounterId || source?.encounterId || "",
                sourceField: selected?.sourceField || source?.field || "MANUAL",
                sourceFingerprint: selected ? "" : source?.fingerprint || "",
              };
              const fields =
                mode === "MEDICATION"
                  ? {
                      name: str("name"),
                      strength: str("strength"),
                      dose: str("dose"),
                      route: str("route"),
                      frequency: str("frequency"),
                      eye: str("eye"),
                      status,
                      verification: str("verification"),
                      reportedBy: str("reportedBy"),
                      startedOn: str("startedOn"),
                      stoppedOn: status === "STOPPED" ? str("stoppedOn") : "",
                      notes: str("notes"),
                    }
                  : {
                      title: str("title"),
                      description: str("description"),
                      status,
                      followUpOn: str("followUpOn"),
                      relatedProblemId: str("relatedProblemId"),
                    };
              start(() =>
                save("SAVE", {
                  ...origin,
                  fields,
                  ...(mode === "CARE_PLAN"
                    ? {
                        taskMode,
                        taskVersion: task?.version || 0,
                        assigneeId: str("assigneeId"),
                        taskStatus: str("taskStatus") || task?.status || "OPEN",
                        priority: str("priority") || task?.priority || "ROUTINE",
                      }
                    : {}),
                }),
              );
            }}
          >
            {mode === "RECONCILE" ? (
              <>
                <p className="problem-note">
                  Original narrative: {w.legacyMedications || "not documented"}
                </p>
                <p>
                  Review both that narrative and the structured current/on-hold list. Confirmed none
                  does not delete historical narrative.
                </p>
                <label>
                  Reconciliation outcome
                  <select name="reconciliation" aria-label="Reconciliation outcome">
                    <option value="RECONCILED">Reviewed current medication evidence</option>
                    {!currentMeds.length && (
                      <option value="NO_CURRENT_MEDICATIONS">
                        Confirmed no current medications
                      </option>
                    )}
                    <option value="UNABLE_TO_CONFIRM">Unable to confirm current medications</option>
                  </select>
                </label>
                <label className="billing-check">
                  <input name="legacyAcknowledged" type="checkbox" required />I reviewed the
                  original narrative alongside the structured list
                </label>
              </>
            ) : (
              <>
                {!selected && (
                  <label>
                    Clinical source
                    <select
                      aria-label="Clinical source"
                      value={sourceKey}
                      onChange={(e) => setSource(e.target.value)}
                    >
                      <option value="MANUAL">Manual clinician documentation</option>
                      {sources.map((s) => (
                        <option key={s.encounterId + s.field} value={s.encounterId + ":" + s.field}>
                          {s.signedAt?.slice(0, 10)} · signed {words(s.field)} · {s.signedBy}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {source && !selected && (
                  <blockquote className="problem-note">
                    {source.text}
                    <br />
                    <Link href={`/encounters/${source.encounterId}`}>Open signed source</Link>
                  </blockquote>
                )}
                {mode === "MEDICATION" ? (
                  <>
                    <label>
                      Medication name
                      <input
                        name="name"
                        required
                        minLength={2}
                        maxLength={200}
                        defaultValue={payload?.kind === "MEDICATION" ? payload.name : ""}
                      />
                    </label>
                    <div className="form-grid">
                      {["strength", "dose", "route", "frequency"].map((k) => (
                        <label key={k}>
                          {fieldLabels[k]} (optional)
                          <input
                            name={k}
                            maxLength={k === "frequency" ? 200 : 100}
                            defaultValue={
                              payload?.kind === "MEDICATION" ? String(payload[k as "strength"]) : ""
                            }
                          />
                        </label>
                      ))}
                      <label>
                        Medication laterality
                        <select
                          name="eye"
                          aria-label="Medication laterality"
                          defaultValue={payload?.kind === "MEDICATION" ? payload.eye : "UNKNOWN"}
                        >
                          {Object.entries(eyeLabels).map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Medication verification
                        <select
                          name="verification"
                          aria-label="Medication verification"
                          defaultValue={
                            payload?.kind === "MEDICATION" ? payload.verification : "REPORTED"
                          }
                        >
                          <option value="REPORTED">Reported</option>
                          <option value="VERIFIED">Clinician verified</option>
                        </select>
                      </label>
                      <label>
                        Reported by
                        <select
                          name="reportedBy"
                          aria-label="Reported by"
                          defaultValue={
                            payload?.kind === "MEDICATION" ? payload.reportedBy : "PATIENT"
                          }
                        >
                          {["PATIENT", "CAREGIVER", "CLINICIAN", "EXTERNAL_RECORD"].map((s) => (
                            <option key={s} value={s}>
                              {words(s)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Start date (optional)
                        <input
                          name="startedOn"
                          type="date"
                          defaultValue={payload?.kind === "MEDICATION" ? payload.startedOn : ""}
                        />
                      </label>
                      {status === "STOPPED" && (
                        <label>
                          Stop date (optional)
                          <input
                            name="stoppedOn"
                            type="date"
                            defaultValue={payload?.kind === "MEDICATION" ? payload.stoppedOn : ""}
                          />
                        </label>
                      )}
                    </div>
                    <label>
                      Medication notes
                      <textarea
                        name="notes"
                        maxLength={2000}
                        defaultValue={payload?.kind === "MEDICATION" ? payload.notes : ""}
                      />
                    </label>
                  </>
                ) : (
                  <>
                    <label>
                      Care-plan title
                      <input
                        name="title"
                        required
                        minLength={3}
                        maxLength={160}
                        defaultValue={payload?.kind === "CARE_PLAN" ? payload.title : ""}
                      />
                    </label>
                    <label>
                      Care-plan details
                      <textarea
                        name="description"
                        required
                        minLength={3}
                        maxLength={4000}
                        defaultValue={payload?.kind === "CARE_PLAN" ? payload.description : ""}
                      />
                    </label>
                    <label>
                      Follow-up clinic date (optional without work)
                      <input
                        name="followUpOn"
                        type="date"
                        defaultValue={payload?.kind === "CARE_PLAN" ? payload.followUpOn : ""}
                      />
                    </label>
                    <label>
                      Related problem
                      <select
                        name="relatedProblemId"
                        aria-label="Related problem"
                        defaultValue={payload?.kind === "CARE_PLAN" ? payload.relatedProblemId : ""}
                      >
                        <option value="">No problem link</option>
                        {w.problems.map((p) => (
                          <option key={p.recordId} value={p.recordId}>
                            {p.label} · {words(p.status)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Linked-work action
                      <select
                        aria-label="Linked-work action"
                        value={taskMode}
                        onChange={(e) => setTaskMode(e.target.value)}
                      >
                        {task ? (
                          <>
                            <option value="KEEP">Explicitly leave current task unchanged</option>
                            <option value="SYNC">Update linked task from this plan revision</option>
                          </>
                        ) : (
                          <>
                            <option value="NONE">No linked task</option>
                            <option value="CREATE">Create a clinical follow-up task</option>
                          </>
                        )}
                      </select>
                    </label>
                    <p>
                      {task
                        ? `Current task: ${words(task.status)} · due ${task.dueOn} · ${task.assigneeName || "unassigned"}. Keeping it preserves its current state even when the plan changes.`
                        : "No task is created from a date alone. Choose Create explicitly."}
                    </p>
                    <fieldset
                      className="clinical-task-fields"
                      disabled={!["CREATE", "SYNC"].includes(taskMode)}
                    >
                      <legend>Explicit work changes</legend>
                      <label>
                        Follow-up owner
                        <select
                          name="assigneeId"
                          aria-label="Follow-up owner"
                          defaultValue={task?.assigneeId || ""}
                        >
                          <option value="">Unassigned clinical work</option>
                          {task?.assigneeId &&
                            !w.assignees.some((a) => a.id === task.assigneeId) && (
                              <option value={task.assigneeId}>
                                {task.assigneeName} · no longer eligible
                              </option>
                            )}
                          {w.assignees.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Work status
                        <select
                          name="taskStatus"
                          aria-label="Work status"
                          defaultValue={task?.status || "OPEN"}
                        >
                          {["OPEN", "IN_PROGRESS", "COMPLETED", "CANCELLED"].map((s) => (
                            <option key={s} value={s}>
                              {words(s)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Work priority
                        <select
                          name="priority"
                          aria-label="Work priority"
                          defaultValue={task?.priority || "ROUTINE"}
                        >
                          {["ROUTINE", "HIGH", "URGENT"].map((s) => (
                            <option key={s} value={s}>
                              {words(s)}
                            </option>
                          ))}
                        </select>
                      </label>
                    </fieldset>
                  </>
                )}
                <label>
                  Clinical entry status
                  <select
                    aria-label="Clinical entry status"
                    value={status}
                    onChange={(e) => setStatus(e.target.value)}
                  >
                    {(mode === "MEDICATION"
                      ? ["ACTIVE", "ON_HOLD", "STOPPED"]
                      : ["ACTIVE", "COMPLETED", "CANCELLED"]
                    )
                      .concat(selected ? ["ENTERED_IN_ERROR"] : [])
                      .map((s) => (
                        <option key={s} value={s}>
                          {words(s)}
                        </option>
                      ))}
                  </select>
                </label>
              </>
            )}
            <label>
              Clinical review reason
              <input name="reason" required minLength={3} maxLength={1000} />
            </label>
            <label className="billing-check">
              <input name="reviewed" type="checkbox" required />I reviewed the clinical evidence and
              any explicit linked-work changes
            </label>
            <button className="button primary" disabled={busy}>
              {mode === "RECONCILE"
                ? "Record medication reconciliation"
                : selected
                  ? "Save clinical revision"
                  : "Save clinical entry"}
            </button>
            <button className="button secondary" type="button" onClick={() => open("")}>
              Cancel clinical edits
            </button>
          </form>
        </section>
      )}
      <details>
        <summary>Medication reconciliation history · latest {w.reconciliations.length}</summary>
        {w.reconciliations.map((r) => (
          <section key={r.id}>
            <p>
              {words(r.state)} · {r.actorName} · {r.createdAt} · {r.reason}
            </p>
            <p className="problem-note">
              Reviewed original narrative: {r.legacySnapshot || "not documented"}
            </p>
          </section>
        ))}
      </details>
    </section>
  );
}
