"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { savePatientDetailsAction } from "@/app/actions";
import { detailLabels, type PatientDetails } from "@/lib/patient-details";
import { birthDate, recordStamp } from "@/lib/format";
import { Field } from "./forms";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
export type DetailsRevision = {
  id: string;
  version: number;
  before: unknown;
  after: unknown;
  actorName: string;
  createdAt: string;
};
export function PatientDetailsEditor({
  patientId,
  version,
  details,
  revisions,
}: {
  patientId: string;
  version: number;
  details: PatientDetails;
  revisions: DetailsRevision[];
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(details);
  const original = useRef(details);
  const editVersion = useRef(version);
  const [duplicate, setDuplicate] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const errorNotice = useRef<HTMLDivElement>(null);
  const dirty = editing && JSON.stringify(draft) !== JSON.stringify(original.current);
  useUnsavedPatientChanges(dirty);
  useEffect(() => {
    if (error) {
      errorNotice.current?.focus();
      errorNotice.current?.scrollIntoView({ block: "center" });
    }
  }, [error]);
  function edit() {
    setDraft(details);
    original.current = details;
    editVersion.current = version;
    setEditing(true);
    setDuplicate(false);
    setError("");
    setMessage("");
  }
  function cancel() {
    if (!dirty || window.confirm("Discard the unsaved patient detail edits?")) {
      setEditing(false);
      setError("");
    }
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    setMessage("");
    try {
      const result = await savePatientDetailsAction({
        patientId,
        version: editVersion.current,
        data: draft,
        allowDuplicate: duplicate,
      });
      if (!result.ok)
        setError(result.error || "Patient details could not be saved. Your edits remain here.");
      else {
        setEditing(false);
        setMessage(
          result.changed ? "Patient details updated." : "No patient detail changes to save.",
        );
      }
    } catch {
      setError(
        "Connection interrupted. Your patient detail edits remain here. Retry before leaving.",
      );
    } finally {
      setPending(false);
    }
  }
  const latest = revisions[0];
  return (
    <section className="card padded patient-details-editor" aria-labelledby="patient-details-title">
      <div className="history-section-heading">
        <div>
          <h2 id="patient-details-title">Patient details</h2>
          <p className="history-review-meta">
            Last updated:{" "}
            {latest ? `${recordStamp(latest.createdAt)} · ${latest.actorName}` : "not recorded"}
          </p>
        </div>
        {!editing && (
          <button type="button" className="button secondary" onClick={edit}>
            Edit patient details
          </button>
        )}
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
      {!editing ? (
        <dl className="details-grid">
          {(Object.keys(detailLabels) as (keyof PatientDetails)[]).map((key) => (
            <div key={key}>
              <dt>{detailLabels[key]}</dt>
              <dd>
                {key === "dateOfBirth" ? birthDate(details[key]) : details[key] || "Not provided"}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <form className="stack history-edit-form" onSubmit={(event) => void save(event)}>
          <fieldset disabled={pending} className="form-grid">
            {(Object.keys(detailLabels) as (keyof PatientDetails)[]).map((key) => (
              <Field key={key} label={detailLabels[key]}>
                <input
                  type={
                    key === "dateOfBirth"
                      ? "date"
                      : key === "email"
                        ? "email"
                        : key === "phone"
                          ? "tel"
                          : "text"
                  }
                  required={["firstName", "lastName", "dateOfBirth"].includes(key)}
                  maxLength={
                    key === "phone"
                      ? 50
                      : key === "guardian"
                        ? 300
                        : key === "insurance"
                          ? 500
                          : key === "email"
                            ? 254
                            : key === "dateOfBirth"
                              ? undefined
                              : 100
                  }
                  value={draft[key]}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, [key]: event.target.value }))
                  }
                />
              </Field>
            ))}
            <label className="check">
              <input
                type="checkbox"
                checked={duplicate}
                onChange={(event) => setDuplicate(event.target.checked)}
              />
              I reviewed possible duplicates and confirm this is the intended patient record.
            </label>
          </fieldset>
          <div className="button-group">
            <button className="button primary" disabled={pending}>
              {pending ? "Saving…" : "Save patient details"}
            </button>
            <button type="button" className="button secondary" disabled={pending} onClick={cancel}>
              Cancel patient details
            </button>
            {dirty && <span className="history-unsaved">Unsaved changes</span>}
          </div>
        </form>
      )}
      <details className="details-revisions">
        <summary>Patient detail changes</summary>
        <p className="history-help">
          Most recent 20 updates. Full revisions are included in the record export.
        </p>
        {revisions.length ? (
          revisions.map((revision) => {
            const before = revision.before as PatientDetails,
              after = revision.after as PatientDetails;
            return (
              <article className="activity-diff" key={revision.id}>
                <p className="history-review-meta">
                  {recordStamp(revision.createdAt)} · {revision.actorName}
                </p>
                {(Object.keys(detailLabels) as (keyof PatientDetails)[])
                  .filter((key) => before[key] !== after[key])
                  .map((key) => (
                    <div key={key}>
                      <h3>{detailLabels[key]}</h3>
                      <div className="form-grid">
                        <div>
                          <h4>Before</h4>
                          <p>{before[key] || "Not provided"}</p>
                        </div>
                        <div>
                          <h4>After</h4>
                          <p>{after[key] || "Not provided"}</p>
                        </div>
                      </div>
                    </div>
                  ))}
              </article>
            );
          })
        ) : (
          <p className="muted-text">No patient detail updates recorded.</p>
        )}
      </details>
    </section>
  );
}
