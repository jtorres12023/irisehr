"use client";
import { useState, useRef, useEffect } from "react";
import {
  examPrescriptionValues,
  type ExamSource,
  type PrescriptionExamSource,
} from "@/lib/refraction-workflow";
import type { Findings } from "@/lib/clinical";
export function PrescriptionHandoff({
  source,
  values,
  onCopy,
}: {
  source: PrescriptionExamSource;
  values: Findings;
  onCopy: (values: Findings, evidence: ExamSource) => void;
}) {
  const [open, setOpen] = useState(false),
    [eyes, setEyes] = useState<("OD" | "OS")[]>([]),
    [includeAdd, setIncludeAdd] = useState(false),
    [reviewed, setReviewed] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null),
    opener = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);
  function close() {
    dialog.current?.close();
    setOpen(false);
    opener.current?.focus({ preventScroll: true });
  }
  let copied: Findings = {},
    error = "";
  try {
    copied = examPrescriptionValues(source.findings, eyes, includeAdd);
  } catch (e) {
    error = (e as Error).message;
  }
  return (
    <section className="subcard stack" aria-label="Exam handoff">
      <div>
        <h3>Start from reviewed manifest</h3>
        <p>
          Source: {source.status === "SIGNED" ? "Signed" : "Draft"} exam · version {source.version}.
          Only saved manifest values are available. Review and adjust the prescription before
          issuing.
        </p>
      </div>
      <button
        type="button"
        className="button secondary"
        ref={opener}
        onClick={() => {
          setOpen(true);
          setEyes([]);
          setIncludeAdd(false);
          setReviewed(false);
        }}
      >
        Review exam values
      </button>
      <dialog
        ref={dialog}
        className="modal review-dialog"
        aria-label="Review manifest handoff"
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
      >
        <h2>Review manifest handoff</h2>
        <p>
          Choose the eyes to copy. Sphere, cylinder and axis are shown exactly as recorded. Blank
          source values leave the prescription field unchanged.
        </p>
        <p>
          <strong>{source.findings.cylinderConvention || "Unrecorded"} cylinder</strong> · Source
          exam version {source.version} · {source.status}
        </p>
        <div className="button-group">
          {(["OD", "OS"] as const).map((eye) => (
            <label className="check" key={eye}>
              <input
                type="checkbox"
                checked={eyes.includes(eye)}
                onChange={(e) => {
                  setEyes((old) =>
                    e.target.checked ? [...old, eye] : old.filter((v) => v !== eye),
                  );
                  setReviewed(false);
                }}
              />
              Copy {eye}
            </label>
          ))}
          <label className="check">
            <input
              type="checkbox"
              checked={includeAdd}
              onChange={(e) => {
                setIncludeAdd(e.target.checked);
                setReviewed(false);
              }}
            />
            Include near add
          </label>
        </div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="table-scroll">
          <table className="rx-table">
            <thead>
              <tr>
                <th>Field</th>
                <th>Prescription now</th>
                <th>Exam value</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(copied).map(([key, value]) => (
                <tr key={key}>
                  <th>{key}</th>
                  <td>{values[key] || "Blank"}</td>
                  <td>{value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={reviewed}
            onChange={(e) => setReviewed(e.target.checked)}
          />
          I reviewed the selected eyes, replacements, source status, and cylinder convention.
        </label>
        <div className="button-group">
          <button type="button" className="button secondary" onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            className="button"
            disabled={!eyes.length || !reviewed || !!error}
            onClick={() => {
              onCopy(copied, {
                encounterId: source.encounterId,
                version: source.version,
                eyes,
                includeAdd,
                reviewed: true,
              });
              close();
            }}
          >
            Copy to prescription draft
          </button>
        </div>
      </dialog>
    </section>
  );
}
