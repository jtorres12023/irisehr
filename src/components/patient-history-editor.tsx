"use client";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
import { recordStamp } from "@/lib/format";
import type { UpdateStamp } from "@/lib/patient-activity-types";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { savePatientHistoryAction } from "@/app/actions";
import {
  historyKeys,
  historyLabels,
  historyStatusLabels,
  summarizeHistory,
  type HistoryKey,
  type HistorySections,
  type PatientHistory,
} from "@/lib/patient-history";
import { Field } from "./forms";

type Revision = {
  id: string;
  version: number;
  section: string;
  kind: string;
  before: unknown;
  after: unknown;
  reviewerName: string;
  createdAt: string;
};
const stamp = (value: string) =>
  new Date(value)
    .toISOString()
    .replace("T", " ")
    .replace(/\.\d+Z$/, " UTC");
export function PatientHistoryEditor({
  patientId,
  version,
  history,
  revisions,
  updates,
}: {
  patientId: string;
  version: number;
  history: PatientHistory;
  revisions: Revision[];
  updates: Partial<Record<HistoryKey, UpdateStamp>>;
}) {
  const prefix = useId();
  const errorNotice = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<HistoryKey | null>(null);
  const [draft, setDraft] = useState(history.sections);
  const [editVersion, setEditVersion] = useState(version);
  const original = useRef<HistorySections[HistoryKey] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (error) {
      errorNotice.current?.focus();
      errorNotice.current?.scrollIntoView({ block: "center" });
    }
  }, [error]);
  const dirty = !!editing && JSON.stringify(draft[editing]) !== JSON.stringify(original.current);
  useUnsavedPatientChanges(dirty);
  function edit(key: HistoryKey) {
    if (
      dirty &&
      !window.confirm("Discard the unsaved history edits before editing another section?")
    )
      return;
    setDraft(structuredClone(history.sections));
    original.current = history.sections[key];
    setEditVersion(version);
    setEditing(key);
    setError("");
    setMessage("");
  }
  function update<K extends HistoryKey>(key: K, value: HistorySections[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }
  async function save(key: HistoryKey, reviewOnly = false) {
    setPending(true);
    setError("");
    setMessage("");
    try {
      const result = await savePatientHistoryAction({
        patientId,
        version: reviewOnly ? version : editVersion,
        section: key,
        data: reviewOnly ? undefined : draft[key],
        reviewOnly,
      });
      if (!result.ok)
        setError(result.error || "History could not be saved. Your edits remain here.");
      else {
        setEditing(null);
        setMessage(
          `${historyLabels[key]} ${reviewOnly ? "reviewed with no changes" : "saved and reviewed"}.`,
        );
      }
    } catch {
      setError("Connection interrupted. Your history edits remain here. Retry before leaving.");
    } finally {
      setPending(false);
    }
  }
  function cancel() {
    if (!dirty || window.confirm("Discard the unsaved history edits?")) {
      setEditing(null);
      setError("");
    }
  }
  function form(event: FormEvent, key: HistoryKey) {
    event.preventDefault();
    void save(key);
  }
  const statusField = (key: "allergies" | "familyHistory" | "eyeEvents") => (
    <Field label={`${historyLabels[key]} status`}>
      <select
        value={draft[key].status}
        onChange={(e) =>
          update(key, {
            ...draft[key],
            status: e.target.value as (typeof draft)[typeof key]["status"],
          })
        }
      >
        {Object.entries(historyStatusLabels).map(([value, label]) => (
          <option
            value={value}
            key={value}
            disabled={value !== "PRESENT" && draft[key].entries.length > 0}
          >
            {key === "allergies" && value === "NONE" ? "No known allergies" : label}
          </option>
        ))}
      </select>
    </Field>
  );
  return (
    <div className="patient-history stack">
      <div className="history-intro">
        <h2>Patient history</h2>
        <p>
          Saved history carries across visits. Review each section with the patient; today’s
          symptoms belong in the exam.
        </p>
      </div>
      {error && (
        <div ref={errorNotice} className="notice error" role="alert" tabIndex={-1}>
          {error}
        </div>
      )}
      {message && (
        <div className="notice success" role="status">
          {message}
        </div>
      )}
      {historyKeys.map((key) => {
        const review = history.reviews[key];
        return (
          <section
            className="card padded history-section"
            key={key}
            aria-labelledby={`${prefix}-${key}`}
          >
            <div className="history-section-heading">
              <div>
                <h3 id={`${prefix}-${key}`}>{historyLabels[key]}</h3>
                <p className="history-review-meta">
                  Last updated:{" "}
                  {updates[key]
                    ? `${recordStamp(updates[key]!.at)} · ${updates[key]!.name}`
                    : "not recorded"}
                  <br />
                  Last reviewed:{" "}
                  {review ? `${stamp(review.reviewedAt)} · ${review.reviewerName}` : "not recorded"}
                </p>
              </div>
              {editing !== key && (
                <div className="button-group">
                  <button
                    type="button"
                    className="button secondary"
                    aria-label={`Edit ${historyLabels[key]}`}
                    disabled={pending}
                    onClick={() => edit(key)}
                  >
                    Edit
                  </button>
                  {review && (
                    <button
                      type="button"
                      className="button secondary"
                      aria-label={`Review ${historyLabels[key]} with no changes`}
                      disabled={pending || !!editing}
                      onClick={() => void save(key, true)}
                    >
                      Reviewed—no changes
                    </button>
                  )}
                </div>
              )}
            </div>
            {editing !== key ? (
              <p className="history-section-summary preserve">
                {summarizeHistory(key, history.sections[key])}
              </p>
            ) : (
              <form className="stack history-edit-form" onSubmit={(event) => form(event, key)}>
                <fieldset disabled={pending} className="stack">
                  {key === "allergies" && (
                    <>
                      {statusField("allergies")}
                      {history.sections.allergies.status === "NOT_REVIEWED" && (
                        <p className="history-help">
                          Existing allergy notes are preserved below. Reconcile them into entries
                          before saving a reviewed status. “No known allergies” requires clearing
                          the existing note explicitly.
                        </p>
                      )}
                      {draft.allergies.entries.map((entry, index) => (
                        <fieldset className="history-entry stack" key={index}>
                          <legend>Allergy {index + 1}</legend>
                          <div className="form-grid">
                            <Field label={`Allergy ${index + 1} substance`}>
                              <input
                                required
                                maxLength={200}
                                value={entry.substance}
                                onChange={(e) =>
                                  update("allergies", {
                                    ...draft.allergies,
                                    entries: draft.allergies.entries.map((v, i) =>
                                      i === index ? { ...v, substance: e.target.value } : v,
                                    ),
                                  })
                                }
                              />
                            </Field>
                            <Field label={`Allergy ${index + 1} reaction`}>
                              <input
                                required
                                maxLength={500}
                                placeholder="Reaction or unknown"
                                value={entry.reaction}
                                onChange={(e) =>
                                  update("allergies", {
                                    ...draft.allergies,
                                    entries: draft.allergies.entries.map((v, i) =>
                                      i === index ? { ...v, reaction: e.target.value } : v,
                                    ),
                                  })
                                }
                              />
                            </Field>
                            <Field label={`Allergy ${index + 1} severity`}>
                              <select
                                value={entry.severity}
                                onChange={(e) =>
                                  update("allergies", {
                                    ...draft.allergies,
                                    entries: draft.allergies.entries.map((v, i) =>
                                      i === index
                                        ? {
                                            ...v,
                                            severity: e.target.value as typeof entry.severity,
                                          }
                                        : v,
                                    ),
                                  })
                                }
                              >
                                {["UNSPECIFIED", "MILD", "MODERATE", "SEVERE"].map((v) => (
                                  <option key={v} value={v}>
                                    {v === "UNSPECIFIED"
                                      ? "Unknown / unspecified"
                                      : v.toLowerCase()}
                                  </option>
                                ))}
                              </select>
                            </Field>
                          </div>
                          <button
                            type="button"
                            className="text-link history-remove"
                            onClick={() =>
                              update("allergies", {
                                ...draft.allergies,
                                entries: draft.allergies.entries.filter((_, i) => i !== index),
                              })
                            }
                          >
                            Remove allergy {index + 1}
                          </button>
                        </fieldset>
                      ))}
                      <button
                        type="button"
                        className="button secondary"
                        disabled={draft.allergies.entries.length >= 100}
                        onClick={() =>
                          update("allergies", {
                            ...draft.allergies,
                            status: "PRESENT",
                            entries: [
                              ...draft.allergies.entries,
                              { substance: "", reaction: "", severity: "UNSPECIFIED" },
                            ],
                          })
                        }
                      >
                        Add allergy
                      </button>
                      <Field label="Existing / additional allergy notes">
                        <textarea
                          value={draft.allergies.notes}
                          onChange={(e) =>
                            update("allergies", { ...draft.allergies, notes: e.target.value })
                          }
                          rows={3}
                          maxLength={10000}
                        />
                      </Field>
                    </>
                  )}
                  {key === "familyHistory" && (
                    <>
                      {statusField("familyHistory")}
                      {draft.familyHistory.entries.map((entry, index) => (
                        <fieldset className="history-entry stack" key={index}>
                          <legend>Family history {index + 1}</legend>
                          <div className="form-grid">
                            {(["condition", "relative", "notes"] as const).map((field) => (
                              <Field key={field} label={`Family history ${index + 1} ${field}`}>
                                <input
                                  required={field !== "notes"}
                                  value={entry[field]}
                                  maxLength={
                                    field === "notes" ? 1000 : field === "relative" ? 200 : 300
                                  }
                                  onChange={(e) =>
                                    update("familyHistory", {
                                      ...draft.familyHistory,
                                      entries: draft.familyHistory.entries.map((v, i) =>
                                        i === index ? { ...v, [field]: e.target.value } : v,
                                      ),
                                    })
                                  }
                                />
                              </Field>
                            ))}
                          </div>
                          <button
                            type="button"
                            className="text-link history-remove"
                            onClick={() =>
                              update("familyHistory", {
                                ...draft.familyHistory,
                                entries: draft.familyHistory.entries.filter((_, i) => i !== index),
                              })
                            }
                          >
                            Remove family history {index + 1}
                          </button>
                        </fieldset>
                      ))}
                      <button
                        type="button"
                        className="button secondary"
                        disabled={draft.familyHistory.entries.length >= 100}
                        onClick={() =>
                          update("familyHistory", {
                            ...draft.familyHistory,
                            status: "PRESENT",
                            entries: [
                              ...draft.familyHistory.entries,
                              { condition: "", relative: "", notes: "" },
                            ],
                          })
                        }
                      >
                        Add family history
                      </button>
                      <Field label="Family history notes">
                        <textarea
                          value={draft.familyHistory.notes}
                          onChange={(e) =>
                            update("familyHistory", {
                              ...draft.familyHistory,
                              notes: e.target.value,
                            })
                          }
                          rows={2}
                          maxLength={10000}
                        />
                      </Field>
                    </>
                  )}
                  {key === "eyeEvents" && (
                    <>
                      {statusField("eyeEvents")}
                      {draft.eyeEvents.entries.map((entry, index) => (
                        <fieldset className="history-entry stack" key={index}>
                          <legend>Eye event {index + 1}</legend>
                          <div className="form-grid">
                            <Field label={`Eye event ${index + 1} type`}>
                              <select
                                value={entry.kind}
                                onChange={(e) =>
                                  update("eyeEvents", {
                                    ...draft.eyeEvents,
                                    entries: draft.eyeEvents.entries.map((v, i) =>
                                      i === index
                                        ? { ...v, kind: e.target.value as typeof entry.kind }
                                        : v,
                                    ),
                                  })
                                }
                              >
                                <option value="SURGERY">Surgery</option>
                                <option value="INJURY">Injury</option>
                              </select>
                            </Field>
                            <Field label={`Eye event ${index + 1} eye`}>
                              <select
                                value={entry.eye}
                                onChange={(e) =>
                                  update("eyeEvents", {
                                    ...draft.eyeEvents,
                                    entries: draft.eyeEvents.entries.map((v, i) =>
                                      i === index
                                        ? { ...v, eye: e.target.value as typeof entry.eye }
                                        : v,
                                    ),
                                  })
                                }
                              >
                                <option value="UNKNOWN">Unknown</option>
                                <option value="OD">OD · Right eye</option>
                                <option value="OS">OS · Left eye</option>
                                <option value="OU">OU · Both eyes</option>
                              </select>
                            </Field>
                            <Field label={`Eye event ${index + 1} description`}>
                              <input
                                required
                                maxLength={500}
                                value={entry.description}
                                onChange={(e) =>
                                  update("eyeEvents", {
                                    ...draft.eyeEvents,
                                    entries: draft.eyeEvents.entries.map((v, i) =>
                                      i === index ? { ...v, description: e.target.value } : v,
                                    ),
                                  })
                                }
                              />
                            </Field>
                            <Field
                              label={`Eye event ${index + 1} date`}
                              hint="Leave blank if the date is unknown."
                            >
                              <input
                                type="date"
                                value={entry.date}
                                onChange={(e) =>
                                  update("eyeEvents", {
                                    ...draft.eyeEvents,
                                    entries: draft.eyeEvents.entries.map((v, i) =>
                                      i === index ? { ...v, date: e.target.value } : v,
                                    ),
                                  })
                                }
                              />
                            </Field>
                            <Field label={`Eye event ${index + 1} treating provider`}>
                              <input
                                maxLength={300}
                                value={entry.provider}
                                onChange={(e) =>
                                  update("eyeEvents", {
                                    ...draft.eyeEvents,
                                    entries: draft.eyeEvents.entries.map((v, i) =>
                                      i === index ? { ...v, provider: e.target.value } : v,
                                    ),
                                  })
                                }
                              />
                            </Field>
                            <Field label={`Eye event ${index + 1} notes`}>
                              <input
                                maxLength={1000}
                                value={entry.notes}
                                onChange={(e) =>
                                  update("eyeEvents", {
                                    ...draft.eyeEvents,
                                    entries: draft.eyeEvents.entries.map((v, i) =>
                                      i === index ? { ...v, notes: e.target.value } : v,
                                    ),
                                  })
                                }
                              />
                            </Field>
                          </div>
                          <button
                            type="button"
                            className="text-link history-remove"
                            onClick={() =>
                              update("eyeEvents", {
                                ...draft.eyeEvents,
                                entries: draft.eyeEvents.entries.filter((_, i) => i !== index),
                              })
                            }
                          >
                            Remove eye event {index + 1}
                          </button>
                        </fieldset>
                      ))}
                      <button
                        type="button"
                        className="button secondary"
                        disabled={draft.eyeEvents.entries.length >= 100}
                        onClick={() =>
                          update("eyeEvents", {
                            ...draft.eyeEvents,
                            status: "PRESENT",
                            entries: [
                              ...draft.eyeEvents.entries,
                              {
                                kind: "SURGERY",
                                eye: "UNKNOWN",
                                description: "",
                                date: "",
                                provider: "",
                                notes: "",
                              },
                            ],
                          })
                        }
                      >
                        Add eye surgery or injury
                      </button>
                      <Field label="Eye surgeries & injuries notes">
                        <textarea
                          value={draft.eyeEvents.notes}
                          onChange={(e) =>
                            update("eyeEvents", { ...draft.eyeEvents, notes: e.target.value })
                          }
                          rows={2}
                          maxLength={10000}
                        />
                      </Field>
                    </>
                  )}
                  {(key === "medications" ||
                    key === "medicalHistory" ||
                    key === "ocularHistory") && (
                    <Field
                      label={historyLabels[key]}
                      hint="Record the history, none reported, or patient uncertainty."
                    >
                      <textarea
                        value={draft[key].text}
                        onChange={(e) => update(key, { text: e.target.value })}
                        rows={4}
                        required
                        maxLength={10000}
                      />
                    </Field>
                  )}
                </fieldset>
                <div className="button-group">
                  <button className="button primary" disabled={pending}>
                    {pending ? "Saving…" : "Save & mark reviewed"}
                  </button>
                  <button
                    type="button"
                    className="button secondary"
                    disabled={pending}
                    onClick={cancel}
                  >
                    Cancel
                  </button>
                  {dirty && <span className="history-unsaved">Unsaved changes</span>}
                </div>
              </form>
            )}
          </section>
        );
      })}
      <details className="card padded history-revisions">
        <summary>History changes & reviews</summary>
        <p className="history-help">
          Most recent 50 actions. Full history is included in the record export.
        </p>
        {revisions.length ? (
          revisions.map((revision) => {
            const key = revision.section as HistoryKey;
            return (
              <article key={revision.id}>
                <h3>
                  {historyLabels[key]} ·{" "}
                  {revision.kind === "REVIEW" ? "Reviewed, no changes" : "Updated"}
                </h3>
                <p className="history-review-meta">
                  {stamp(revision.createdAt)} · {revision.reviewerName} · Version {revision.version}
                </p>
                {revision.kind !== "REVIEW" && (
                  <div className="form-grid">
                    <div>
                      <h4>Before</h4>
                      <p className="preserve">
                        {summarizeHistory(key, revision.before as HistorySections[HistoryKey])}
                      </p>
                    </div>
                    <div>
                      <h4>After</h4>
                      <p className="preserve">
                        {summarizeHistory(key, revision.after as HistorySections[HistoryKey])}
                      </p>
                    </div>
                  </div>
                )}
              </article>
            );
          })
        ) : (
          <p>No history changes or reviews recorded yet.</p>
        )}
      </details>
    </div>
  );
}
