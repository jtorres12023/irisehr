"use client";
import Link from "next/link";
import { useState, useRef, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { ProblemWorkspace as W } from "@/lib/problems/service";
import { problemStatuses, problemEyes, eyeLabels } from "@/lib/problems/contract";
import { patientProblemAction } from "@/app/problem-actions";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
const words = (s: string) => s.toLowerCase().replaceAll("_", " ");
export function PatientProblems({ w }: { w: W }) {
  const router = useRouter(),
    [busy, start] = useTransition(),
    [error, setError] = useState(""),
    [dirty, setDirty] = useState(false),
    [edit, setEdit] = useState(""),
    [mode, setMode] = useState<"SAVE" | "REVIEW" | "">(""),
    [sourceKey, setSource] = useState("MANUAL"),
    [status, setStatus] = useState("ACTIVE"),
    [nonce, setNonce] = useState(0),
    retry = useRef<{ fp: string; key: string } | null>(null);
  useUnsavedPatientChanges(dirty);
  const selected = w.current.find((p) => p.problemId === edit),
    source = w.sources.find((s) => s.encounterId + ":" + s.field === sourceKey);
  async function save(kind: "SAVE" | "REVIEW", data: Record<string, unknown>) {
    const fp = JSON.stringify({ kind, data });
    if (retry.current?.fp !== fp) retry.current = { fp, key: crypto.randomUUID() };
    setError("");
    try {
      const r = await patientProblemAction(kind, { ...data, operationKey: retry.current.key });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      retry.current = null;
      setDirty(false);
      setMode("");
      setEdit("");
      setSource("MANUAL");
      setStatus("ACTIVE");
      setNonce((n) => n + 1);
      router.refresh();
    } catch {
      setError("Connection lost. Retry unchanged details or refresh to check the saved revision.");
    }
  }
  function switchEditor(next: "SAVE" | "REVIEW") {
    if (dirty && !confirm("Discard unsaved problem edits?")) return;
    setMode(mode === next ? "" : next);
    setEdit("");
    setSource("MANUAL");
    setStatus("ACTIVE");
    setDirty(false);
    setNonce((n) => n + 1);
  }
  const review = (d: FormData) => ({
    patientId: w.patientId,
    reason: String(d.get("reason") || ""),
    reviewed: d.get("reviewed") === "on",
  });
  const active = w.current.filter((p) => p.status === "ACTIVE"),
    other = w.current.filter((p) => p.status !== "ACTIVE");
  function entry(p: W["current"][number]) {
    return (
      <article className="problem-entry" key={p.id}>
        <div className="billing-actions">
          <h3>{p.label}</h3>
          <span>
            {eyeLabels[p.eye as keyof typeof eyeLabels]} · {words(p.verification)} ·{" "}
            {words(p.status)}
          </span>
          {w.canEdit && p.status !== "ENTERED_IN_ERROR" && (
            <button
              className="button secondary"
              type="button"
              onClick={() => {
                if (dirty && !confirm("Discard unsaved problem edits?")) return;
                setMode("SAVE");
                setEdit(p.problemId);
                setStatus(p.status);
                setSource("MANUAL");
                setNonce((n) => n + 1);
                setDirty(false);
              }}
            >
              Revise {p.label}
            </button>
          )}
        </div>
        <p>
          {p.code && `Code as entered: ${p.code} · `}Onset {p.onsetOn || "unknown"}
          {p.status === "RESOLVED" && ` · resolved ${p.resolvedOn || "date unknown"}`}
        </p>
        {p.notes && <p className="problem-note">{p.notes}</p>}
        <p className="record-update-meta">
          v{p.version} · {p.actorName} · {new Date(p.createdAt).toISOString()} · {p.reason}
        </p>
        {p.sourceEncounterId ? (
          <p>
            Origin:{" "}
            <Link href={`/encounters/${p.sourceEncounterId}`}>
              signed encounter · {words(p.sourceField)}
            </Link>
          </p>
        ) : (
          <p>Origin: manually documented by clinician.</p>
        )}
        <details>
          <summary>Problem revision history</summary>
          {w.revisions
            .filter((r) => r.problemId === p.problemId)
            .sort((a, b) => b.version - a.version)
            .map((r) => (
              <section key={r.id}>
                <h4>
                  v{r.version} · {r.label} · {words(r.status)} ·{" "}
                  {eyeLabels[r.eye as keyof typeof eyeLabels]}
                </h4>
                <p>
                  {words(r.verification)} · onset {r.onsetOn || "unknown"} · resolution{" "}
                  {r.resolvedOn || "not recorded"}
                  {r.code && ` · code ${r.code}`}
                </p>
                <p className="problem-note">{r.notes}</p>
                <p>
                  {r.actorName} · {new Date(r.createdAt).toISOString()} · {r.reason}
                </p>
                {r.reviewEncounterId && (
                  <Link href={`/encounters/${r.reviewEncounterId}`}>
                    Supporting review encounter
                  </Link>
                )}
              </section>
            ))}
          {p.sourceEncounterId && (
            <details>
              <summary>Original promoted text</summary>
              <p className="problem-note">
                {String((p.sourceSnapshot as { text?: string }).text || "")}
              </p>
            </details>
          )}
        </details>
      </article>
    );
  }
  return (
    <section className="card padded problem-workspace">
      <h2>Persistent problems</h2>
      <p>
        Encounter findings remain visit-specific until a clinician explicitly promotes them. No
        diagnosis or laterality is inferred.
      </p>
      <p role="status">
        {w.reviewCurrent
          ? `${w.review?.state === "NO_ACTIVE_PROBLEMS" ? "Reviewed · no active problems" : "Problem list reviewed"} · ${w.review?.actorName} · ${new Date(w.review!.createdAt).toISOString()}`
          : w.review
            ? "Problems changed since the last list review. Reconcile the current list."
            : "Problem list not yet reviewed. An empty list does not establish no active problems."}
      </p>
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      <h3>Active problems · {active.length}</h3>
      {active.length ? active.map(entry) : <p>No active entries documented.</p>}
      {!!other.length && (
        <details>
          <summary>Inactive, resolved and entered-in-error problems · {other.length}</summary>
          {other.map(entry)}
        </details>
      )}
      {w.canEdit && (
        <>
          <details open={mode === "SAVE"} key={edit + nonce}>
            <summary
              onClick={(e) => {
                e.preventDefault();
                switchEditor("SAVE");
              }}
            >
              {selected ? `Revise problem · ${selected.label}` : "Add a persistent problem"}
            </summary>
            <form
              className="billing-form"
              onChange={() => setDirty(true)}
              onSubmit={(e) => {
                e.preventDefault();
                const d = new FormData(e.currentTarget);
                start(() =>
                  save("SAVE", {
                    ...review(d),
                    problemId: selected?.problemId || "",
                    version: selected?.version || 0,
                    sourceEncounterId: selected?.sourceEncounterId || source?.encounterId || "",
                    sourceField: selected?.sourceField || source?.field || "MANUAL",
                    sourceFingerprint: selected ? "" : source?.fingerprint || "",
                    reviewEncounterId: String(d.get("reviewEncounterId") || ""),
                    fields: {
                      label: String(d.get("label")),
                      code: String(d.get("code")),
                      eye: String(d.get("eye")),
                      status,
                      verification: String(d.get("verification")),
                      onsetOn: String(d.get("onsetOn") || ""),
                      resolvedOn: status === "RESOLVED" ? String(d.get("resolvedOn") || "") : "",
                      notes: String(d.get("notes") || ""),
                    },
                  }),
                );
              }}
            >
              {!selected && (
                <label>
                  Problem source
                  <select
                    aria-label="Problem source"
                    value={sourceKey}
                    onChange={(e) => setSource(e.target.value)}
                  >
                    <option value="MANUAL">Manual clinician entry</option>
                    {w.sources.map((s) => (
                      <option key={s.encounterId + s.field} value={s.encounterId + ":" + s.field}>
                        {s.signedAt?.slice(0, 10)} · {words(s.field)} · {s.signedBy}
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
              <label>
                Problem description
                <input
                  name="label"
                  required
                  minLength={2}
                  maxLength={200}
                  defaultValue={selected?.label || ""}
                />
              </label>
              <div className="form-grid">
                <label>
                  Laterality
                  <select
                    name="eye"
                    aria-label="Laterality"
                    defaultValue={selected?.eye || "UNKNOWN"}
                  >
                    {problemEyes.map((k) => (
                      <option key={k} value={k}>
                        {eyeLabels[k]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Clinical verification
                  <select
                    name="verification"
                    aria-label="Clinical verification"
                    defaultValue={selected?.verification || "SUSPECTED"}
                  >
                    <option value="SUSPECTED">Suspected</option>
                    <option value="CONFIRMED">Confirmed</option>
                  </select>
                </label>
                <label>
                  Problem status
                  <select
                    aria-label="Problem status"
                    value={status}
                    onChange={(e) => setStatus(e.target.value)}
                  >
                    {problemStatuses
                      .filter((s) => !!selected || s !== "ENTERED_IN_ERROR")
                      .map((s) => (
                        <option key={s} value={s}>
                          {words(s)}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  Code (optional, as entered)
                  <input name="code" maxLength={40} defaultValue={selected?.code || ""} />
                </label>
                <label>
                  Onset date (optional)
                  <input type="date" name="onsetOn" defaultValue={selected?.onsetOn || ""} />
                </label>
                {status === "RESOLVED" && (
                  <label>
                    Resolution date (optional)
                    <input
                      type="date"
                      name="resolvedOn"
                      defaultValue={selected?.resolvedOn || ""}
                    />
                  </label>
                )}
              </div>
              <label>
                Problem notes
                <textarea name="notes" maxLength={2000} defaultValue={selected?.notes || ""} />
              </label>
              <label>
                Supporting review encounter (optional)
                <select
                  name="reviewEncounterId"
                  aria-label="Supporting review encounter"
                  defaultValue=""
                >
                  <option value="">No additional encounter link</option>
                  {w.sources
                    .filter((s, i, a) => a.findIndex((n) => n.encounterId === s.encounterId) === i)
                    .map((s) => (
                      <option key={s.encounterId} value={s.encounterId}>
                        {s.signedAt?.slice(0, 10)} · {s.signedBy}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Change reason
                <input name="reason" required minLength={3} maxLength={1000} />
              </label>
              <label className="billing-check">
                <input name="reviewed" type="checkbox" required />I reviewed this problem,
                laterality, status and source
              </label>
              <button className="button primary" disabled={busy}>
                {selected ? "Save problem revision" : "Add problem"}
              </button>
              {selected && (
                <button
                  className="button secondary"
                  type="button"
                  onClick={() => {
                    if (dirty && !confirm("Discard unsaved problem edits?")) return;
                    setMode("");
                    setEdit("");
                    setDirty(false);
                    setStatus("ACTIVE");
                    setNonce((n) => n + 1);
                  }}
                >
                  Cancel revision
                </button>
              )}
            </form>
          </details>
          <details open={mode === "REVIEW"} key={"review" + nonce}>
            <summary
              onClick={(e) => {
                e.preventDefault();
                switchEditor("REVIEW");
              }}
            >
              Record problem-list review
            </summary>
            <form
              className="billing-form"
              onChange={() => setDirty(true)}
              onSubmit={(e) => {
                e.preventDefault();
                const d = new FormData(e.currentTarget);
                start(() =>
                  save("REVIEW", {
                    ...review(d),
                    basisFingerprint: w.basisFingerprint,
                    state: String(d.get("state")),
                  }),
                );
              }}
            >
              <label>
                List review outcome
                <select name="state" aria-label="List review outcome">
                  <option value="REVIEWED">Reviewed current list</option>
                  {!active.length && (
                    <option value="NO_ACTIVE_PROBLEMS">Reviewed · no active problems</option>
                  )}
                </select>
              </label>
              <label>
                Review reason
                <input name="reason" required minLength={3} maxLength={1000} />
              </label>
              <label className="billing-check">
                <input name="reviewed" type="checkbox" required />I reconciled the current problem
                list
              </label>
              <button className="button secondary" disabled={busy}>
                Record list review
              </button>
            </form>
          </details>
        </>
      )}
      <details>
        <summary>List-review history · latest {w.reviews.length}</summary>
        {w.reviews.map((r) => (
          <p key={r.id}>
            v{r.version} · {words(r.state)} · {r.actorName} · {new Date(r.createdAt).toISOString()}{" "}
            · {r.reason}
          </p>
        ))}
      </details>
    </section>
  );
}
