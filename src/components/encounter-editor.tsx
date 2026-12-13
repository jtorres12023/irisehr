"use client";

import { useEffect, useRef, useState, useCallback, Fragment, type ReactNode } from "react";
import { ObjectiveStartingPoint } from "./objective-starting-point";
import type { RefractionView } from "@/lib/instruments/contract";
import type { StartingPointEvent, StartingPointHistory } from "@/lib/refraction-workflow";
import { recordStamp } from "@/lib/format";
import type { UpdateStamp } from "@/lib/patient-activity-types";
import { useRouter } from "next/navigation";
import { Check, Cloud, AlertCircle, FileCheck2 } from "lucide-react";
import { examFindingGroups, noteFields, contactFields, type Findings } from "@/lib/clinical";
import { saveAction, signAction } from "@/app/actions";
import { Field } from "./forms";
import { MeasurementStepper } from "./measurement-stepper";
import { ExamNote } from "./exam-note";
import { QuickPhraseDialog } from "./quick-phrase-dialog";
import {
  appendQuickPhrase,
  type QuickPhrase,
  type PhraseEvent,
  type PhraseTarget,
} from "@/lib/exam-entry";

type Draft = { findings: Findings; diagnosis: string; procedureCodes: string };
export function EncounterEditor({
  id,
  initialVersion,
  initial,
  template,
  canSign,
  previous,
  previousDate,
  patientIdentity,
  lastUpdate,
  patientHistory,
  refractionRecords,
  objectiveRecords,
  initialStartingPoints,
  initialQuickPhrases,
}: {
  id: string;
  initialVersion: number;
  initial: Draft;
  template: string;
  canSign: boolean;
  previous: Findings | null;
  previousDate?: string;
  patientIdentity: string;
  lastUpdate: UpdateStamp | null;
  patientHistory: {
    medications: string;
    medicalHistory: string;
    ocularHistory: string;
    familyHistory: string;
    eyeEvents: string;
  };
  refractionRecords?: ReactNode;
  objectiveRecords: RefractionView[];
  initialStartingPoints: StartingPointHistory[];
  initialQuickPhrases: QuickPhrase[];
}) {
  const router = useRouter();
  const [draft, setDraft] = useState(initial);
  const [updated, setUpdated] = useState(lastUpdate);
  const [status, setStatus] = useState("All changes saved");
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showPrior, setShowPrior] = useState(false);
  const [review, setReview] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [signing, setSigning] = useState(false);
  const current = useRef(draft),
    version = useRef(initialVersion),
    saved = useRef(JSON.stringify(initial));
  const pending = useRef<Promise<boolean> | null>(null);
  const phraseEvents = useRef<PhraseEvent[]>([]);
  const startingPointEvents = useRef<StartingPointEvent[]>([]);
  const [startingPointHistory, setStartingPointHistory] = useState(initialStartingPoints);
  const [operationVersion, setOperationVersion] = useState(0);
  const [quickPhrases, setQuickPhrases] = useState(initialQuickPhrases);
  const [phraseTarget, setPhraseTarget] = useState<PhraseTarget | null>(null);
  const phraseOpener = useRef<HTMLButtonElement | null>(null);
  const [phraseUndo, setPhraseUndo] = useState<
    Partial<Record<PhraseTarget, { before: string; after: string; event: PhraseEvent }>>
  >({});
  const [powerStep, setPowerStep] = useState("0.25");
  const [axisStep, setAxisStep] = useState("1");
  const [shortcuts, setShortcuts] = useState(false);
  const shortcutsButton = useRef<HTMLButtonElement>(null);
  const shortcutsDialog = useRef<HTMLDialogElement>(null);
  function closeShortcuts() {
    shortcutsDialog.current?.close();
    setShortcuts(false);
    shortcutsButton.current?.focus({ preventScroll: true });
  }
  current.current = draft;

  const persist = useCallback(async (): Promise<boolean> => {
    if (pending.current) return pending.current;
    const operation = async () => {
      setSaving(true);
      setError("");
      try {
        while (
          JSON.stringify(current.current) !== saved.current ||
          phraseEvents.current.length ||
          startingPointEvents.current.length
        ) {
          const snapshot = current.current,
            signature = JSON.stringify(snapshot);
          setStatus("Saving changes…");
          const events = [...phraseEvents.current];
          const startingPoints = [...startingPointEvents.current];
          const response = await saveAction({
            id,
            version: version.current,
            ...snapshot,
            phraseEvents: events,
            startingPoints,
          });
          if (!response.ok || !response.version) {
            setError(response.error || "Save failed. Your edits remain in this page.");
            setStatus("Changes not saved");
            return false;
          }
          version.current = response.version;
          if (response.savedAt && response.savedBy)
            setUpdated({ at: response.savedAt, name: response.savedBy });
          saved.current = signature;
          const completed = new Set(events.map((event) => event.id));
          phraseEvents.current = phraseEvents.current.filter((event) => !completed.has(event.id));
          const completedCopies = new Set(startingPoints.map((e) => e.id));
          startingPointEvents.current = startingPointEvents.current.filter(
            (e) => !completedCopies.has(e.id),
          );
        }
        setDirty(false);
        setStatus("All changes saved");
        return true;
      } catch {
        setError(
          "Connection interrupted. Your changes remain in this page. Reconnect and retry before leaving.",
        );
        setStatus("Changes not saved");
        return false;
      } finally {
        setSaving(false);
      }
    };
    pending.current = operation();
    try {
      return await pending.current;
    } finally {
      pending.current = null;
    }
  }, [id]);

  useEffect(() => {
    const changed =
      JSON.stringify(draft) !== saved.current ||
      phraseEvents.current.length > 0 ||
      startingPointEvents.current.length > 0;
    setDirty(changed);
    if (!changed) return;
    setStatus("Unsaved changes");
    const timeout = setTimeout(() => {
      void persist();
    }, 1400);
    return () => clearTimeout(timeout);
  }, [draft, persist, operationVersion]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const navigate = (event: MouseEvent) => {
      const anchor = (event.target as HTMLElement).closest("a[href]");
      if (
        anchor &&
        !window.confirm("This encounter has unsaved changes. Leave and discard those edits?")
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const leaveWorkspace = (event: SubmitEvent) => {
      if (
        (event.target as HTMLElement).matches("form[data-workspace-navigation]") &&
        !window.confirm("This encounter has unsaved changes. Leave and discard those edits?")
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", navigate, true);
    document.addEventListener("submit", leaveWorkspace, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", navigate, true);
      document.removeEventListener("submit", leaveWorkspace, true);
    };
  }, [dirty]);

  const update = (key: string, value: string) =>
    setDraft((d) => ({ ...d, findings: { ...d.findings, [key]: value } }));
  function recordPhrase(event: PhraseEvent) {
    phraseEvents.current.push(event);
    setOperationVersion((value) => value + 1);
  }
  function closePhrases() {
    setPhraseTarget(null);
    phraseOpener.current?.focus({ preventScroll: true });
  }
  function insertPhrase(phrase: QuickPhrase) {
    const target = phrase.target,
      before = current.current.findings[target] || "",
      after = appendQuickPhrase(before, phrase.text);
    if (after.length > 10000) return;
    const event: PhraseEvent = {
      id: crypto.randomUUID(),
      phraseId: phrase.id,
      target,
      kind: "INSERT",
    };
    update(target, after);
    recordPhrase(event);
    setPhraseUndo((old) => ({ ...old, [target]: { before, after, event } }));
    closePhrases();
  }
  const note = (field: { key: string; label: string; placeholder?: string }) => {
    const target = field.key as PhraseTarget,
      undo = phraseUndo[target];
    return (
      <ExamNote
        key={target}
        target={target}
        label={field.label}
        value={draft.findings[target] || ""}
        onChange={(value) => update(target, value)}
        placeholder={field.placeholder}
        prior={showPrior ? previous?.[target] : undefined}
        onPhrases={(key, opener) => {
          phraseOpener.current = opener;
          setPhraseTarget(key);
        }}
        undo={
          undo
            ? {
                available: draft.findings[target] === undo.after,
                run: () => {
                  if (current.current.findings[target] !== undo.after) return;
                  update(target, undo.before);
                  recordPhrase({
                    id: crypto.randomUUID(),
                    phraseId: undo.event.phraseId,
                    target,
                    kind: "UNDO",
                    undoOf: undo.event.id,
                  });
                  setPhraseUndo((old) => ({ ...old, [target]: undefined }));
                },
              }
            : undefined
        }
      />
    );
  };
  const measurement = (field: { key: string; label: string; unit: string }, eye: string) => {
    const key = `${field.key}${eye}`,
      numeric = ["sphere", "cylinder", "axis", "add", "iop", "kFlat", "kSteep"].includes(field.key);
    return (
      <>
        {numeric ? (
          <MeasurementStepper
            label={`${field.label} ${eye}`}
            value={draft.findings[key] || ""}
            onChange={(value) => update(key, value)}
            increment={field.key === "axis" ? axisStep : field.key === "iop" ? "1" : powerStep}
            unit={field.unit}
            min={field.key === "axis" || field.key === "iop" ? 0 : undefined}
            max={field.key === "axis" ? 180 : undefined}
          />
        ) : (
          <input
            aria-label={`${field.label} ${eye}`}
            value={draft.findings[key] || ""}
            placeholder="Not documented"
            onChange={(event) => update(key, event.target.value)}
          />
        )}
        {showPrior && previous?.[key] && (
          <small className="prior-value">Prior: {previous[key]}</small>
        )}
      </>
    );
  };
  useEffect(() => {
    const saveShortcut = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "s" &&
        !event.isComposing &&
        !document.querySelector("dialog[open]")
      ) {
        event.preventDefault();
        if (!event.repeat && !signing) void persist();
      }
    };
    document.addEventListener("keydown", saveShortcut);
    return () => document.removeEventListener("keydown", saveShortcut);
  }, [persist, signing]);
  async function sign() {
    setSigning(true);
    try {
      if (!(await persist())) return;
      const response = await signAction(id, version.current);
      if (!response.ok) setError(response.error || "Signing failed.");
      else {
        setReview(false);
        router.refresh();
      }
    } catch {
      setError("Signing could not be confirmed. Reload the chart before trying again.");
    } finally {
      setSigning(false);
    }
  }
  return (
    <>
      <div className="editor-toolbar no-print">
        <div className="editor-save-context">
          <strong>{patientIdentity}</strong>
          <span
            role="status"
            aria-live="polite"
            className={error ? "save-status failed" : "save-status"}
          >
            {error ? <AlertCircle size={16} /> : saving ? <Cloud size={16} /> : <Check size={16} />}
            {status}
          </span>
          <small className="editor-updated">
            Last updated:{" "}
            {updated ? `${recordStamp(updated.at)} · ${updated.name}` : "not recorded"}
          </small>
        </div>
        <div className="button-group">
          {previous && (
            <label className="check">
              <input
                type="checkbox"
                checked={showPrior}
                onChange={(e) => setShowPrior(e.target.checked)}
              />{" "}
              Compare prior exam
            </label>
          )}
          <button
            className="button secondary small"
            aria-keyshortcuts="Control+S Meta+S"
            onClick={() => void persist()}
            disabled={saving || signing}
          >
            Save now
          </button>
          {canSign && (
            <button
              className="button primary small"
              onClick={() => setReview(true)}
              disabled={saving || signing}
            >
              <FileCheck2 size={16} /> Review & sign
            </button>
          )}
        </div>
      </div>
      {error && (
        <div role="alert" className="notice error">
          {error}
        </div>
      )}
      <div className="exam-layout">
        <aside className="exam-outline no-print" aria-label="Exam navigation and context">
          <nav aria-label="Exam sections">
            <h2>In this exam</h2>
            {[
              { id: "exam-history", label: "History & symptoms" },
              ...examFindingGroups.map((group) => ({ id: `exam-${group.id}`, label: group.label })),
              ...(template === "CONTACT_LENS"
                ? [{ id: "exam-contact", label: "Contact lens fitting" }]
                : []),
              { id: "exam-assessment", label: "Assessment & plan" },
              { id: "exam-codes", label: "Diagnosis & billing codes" },
            ].map((section) => (
              <button
                type="button"
                key={section.id}
                onClick={() => {
                  const target = document.getElementById(section.id);
                  target?.scrollIntoView({ block: "start" });
                  target?.focus({ preventScroll: true });
                }}
              >
                {section.label}
              </button>
            ))}
          </nav>
          <details className="exam-context-details">
            <summary>Patient history</summary>
            <dl>
              {Object.entries({
                Medications: patientHistory.medications,
                "Ocular history": patientHistory.ocularHistory,
                "Medical history": patientHistory.medicalHistory,
                "Family history": patientHistory.familyHistory,
                "Eye surgeries & injuries": patientHistory.eyeEvents,
              }).map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value || "Not documented"}</dd>
                </div>
              ))}
            </dl>
          </details>
          {previous && (
            <details className="exam-context-details">
              <summary>
                Previous signed exam <span>{previousDate}</span>
              </summary>
              <p className="preserve">{previous.assessment || "No assessment documented."}</p>
              <p className="muted-text">
                Use “Compare prior exam” to show prior values alongside this draft.
              </p>
            </details>
          )}
          <button
            ref={shortcutsButton}
            type="button"
            className="button secondary exam-shortcut-button"
            onClick={() => setShortcuts(true)}
          >
            Keyboard shortcuts
          </button>
          <p className="exam-signing-note">
            Chief complaint, assessment, and plan are required to sign. Review the full exam for
            clinical completeness.
          </p>
        </aside>
        <div className="exam-sections stack">
          <section className="card padded exam-section" aria-labelledby="exam-history">
            <h2 id="exam-history" tabIndex={-1}>
              History & reason for visit
            </h2>
            <div className="exam-note-fields">{noteFields.slice(0, 2).map(note)}</div>
          </section>
          <p className="exam-documentation-note">
            Blank fields mean not documented. Findings are never assumed normal.
          </p>
          {examFindingGroups.map((group) => (
            <section
              className="card exam-section"
              key={group.id}
              aria-labelledby={`exam-${group.id}`}
            >
              <div className="card-header">
                <h2 id={`exam-${group.id}`} tabIndex={-1}>
                  {group.label}
                </h2>
              </div>
              {group.id === "refraction" && (
                <>
                  <ObjectiveStartingPoint
                    records={objectiveRecords}
                    findings={draft.findings}
                    history={startingPointHistory}
                    onApply={(values, event, sourceName) => {
                      const next = {
                        ...current.current,
                        findings: { ...current.current.findings, ...values },
                      };
                      current.current = next;
                      startingPointEvents.current.push(event);
                      setDraft(next);
                      setStartingPointHistory((old) => [
                        ...old,
                        {
                          id: event.id,
                          operationId: event.id,
                          kind: event.kind,
                          refractionId: event.refractionId,
                          before: event.before,
                          after: values,
                          sourceName,
                          actorName: "You",
                          at: new Date().toISOString(),
                          undoOf: event.undoOf,
                        },
                      ]);
                      setOperationVersion((v) => v + 1);
                    }}
                  />
                  <div className="refraction-controls">
                    <Field label="Manifest cylinder convention">
                      <select
                        aria-label="Manifest cylinder convention"
                        value={draft.findings.cylinderConvention || ""}
                        onChange={(e) => update("cylinderConvention", e.target.value)}
                      >
                        <option value="">Not recorded</option>
                        <option value="MINUS">Minus cylinder</option>
                        <option value="PLUS">Plus cylinder</option>
                      </select>
                    </Field>

                    <label>
                      Power step{" "}
                      <select
                        aria-label="Power step"
                        value={powerStep}
                        onChange={(event) => setPowerStep(event.target.value)}
                      >
                        {["0.01", "0.125", "0.25", "0.50"].map((step) => (
                          <option key={step} value={step}>
                            {step} D
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Axis step{" "}
                      <select
                        aria-label="Axis step"
                        value={axisStep}
                        onChange={(event) => setAxisStep(event.target.value)}
                      >
                        {["1", "5", "10"].map((step) => (
                          <option key={step} value={step}>
                            {step}°
                          </option>
                        ))}
                      </select>
                    </label>
                    <p>Type directly or use ↑ / ↓. Enter advances to the next refraction field.</p>
                  </div>
                  <div
                    className="refraction-grid"
                    role="group"
                    aria-label="Manifest refraction"
                    onKeyDown={(event) => {
                      if (
                        event.key !== "Enter" ||
                        event.altKey ||
                        event.ctrlKey ||
                        event.metaKey ||
                        event.nativeEvent.isComposing ||
                        !(event.target instanceof HTMLInputElement)
                      )
                        return;
                      event.preventDefault();
                      const inputs = Array.from(
                        event.currentTarget.querySelectorAll<HTMLInputElement>(
                          "input[data-measurement-input]",
                        ),
                      );
                      const index = inputs.indexOf(event.target);
                      inputs[index + (event.shiftKey ? -1 : 1)]?.focus();
                    }}
                  >
                    <div className="refraction-grid-header" aria-hidden="true">
                      <span>Eye</span>
                      {["Sphere · D", "Cylinder · D", "Axis · °", "Add · D"].map((label) => (
                        <span key={label}>{label}</span>
                      ))}
                    </div>
                    {["OD", "OS"].map((eye) => (
                      <div
                        className="refraction-eye"
                        role="group"
                        aria-label={eye === "OD" ? "Right eye refraction" : "Left eye refraction"}
                        key={eye}
                      >
                        <h3>
                          {eye}
                          <small>{eye === "OD" ? "Right" : "Left"}</small>
                        </h3>
                        {group.fields
                          .filter((field) =>
                            ["sphere", "cylinder", "axis", "add"].includes(field.key),
                          )
                          .map((field) => (
                            <div className="refraction-cell" key={field.key}>
                              <span className="measurement-label">
                                {field.label.replace("Manifest ", "")} · {field.unit}
                              </span>
                              {measurement(field, eye)}
                            </div>
                          ))}
                      </div>
                    ))}
                  </div>
                  <h3 className="keratometry-heading">Keratometry</h3>
                </>
              )}
              <div className="bilateral-header">
                <span>Measurement / finding</span>
                <strong>
                  OD <small>Right eye</small>
                </strong>
                <strong>
                  OS <small>Left eye</small>
                </strong>
              </div>
              {group.fields
                .filter(
                  (field) => group.id !== "refraction" || ["kFlat", "kSteep"].includes(field.key),
                )
                .map((f) => (
                  <Fragment key={f.key}>
                    <div className="bilateral-row">
                      <div className="finding-label">
                        {f.label}
                        <small>{f.unit}</small>
                      </div>
                      {["OD", "OS"].map((eye) => (
                        <div key={eye}>{measurement(f, eye)}</div>
                      ))}
                    </div>
                    {f.key === "iop" && (
                      <div className="padded form-grid iop-details">
                        <Field label="IOP measurement method">
                          <select
                            value={draft.findings.iopMethod || ""}
                            onChange={(e) => update("iopMethod", e.target.value)}
                          >
                            <option value="">Choose method</option>
                            <option>Goldmann applanation</option>
                            <option>iCare</option>
                            <option>Non-contact tonometry</option>
                            <option>Tono-Pen</option>
                            <option>Not assessed</option>
                          </select>
                        </Field>
                        <Field label="Measurement time (UTC)">
                          <input
                            type="datetime-local"
                            value={(draft.findings.measuredAt || "").slice(0, 16)}
                            onChange={(e) =>
                              update(
                                "measuredAt",
                                e.target.value ? new Date(e.target.value + "Z").toISOString() : "",
                              )
                            }
                          />
                        </Field>
                      </div>
                    )}
                  </Fragment>
                ))}
              {group.id === "ocular-health" && (
                <div className="padded exam-note-fields">{noteFields.slice(2, 4).map(note)}</div>
              )}
              {group.id === "refraction" && refractionRecords && (
                <div className="padded reviewed-refractions">
                  <details>
                    <summary>All reviewed measurement records</summary>
                    {refractionRecords}
                  </details>
                </div>
              )}
            </section>
          ))}
          {template === "CONTACT_LENS" && (
            <section className="card padded exam-section" aria-labelledby="exam-contact">
              <h2 id="exam-contact" tabIndex={-1}>
                Contact lens fitting
              </h2>
              <div className="exam-note-fields">{contactFields.map(note)}</div>
            </section>
          )}
          <section className="card padded exam-section" aria-labelledby="exam-assessment">
            <h2 id="exam-assessment" tabIndex={-1}>
              Assessment & plan
            </h2>
            <div className="exam-note-fields">{noteFields.slice(4).map(note)}</div>
          </section>
          <section className="card padded exam-section" aria-labelledby="exam-codes">
            <h2 id="exam-codes" tabIndex={-1}>
              Diagnosis & billing codes
            </h2>
            <div className="form-grid">
              <Field label="Clinician-selected diagnosis codes">
                <textarea
                  value={draft.diagnosis}
                  onChange={(e) => setDraft((d) => ({ ...d, diagnosis: e.target.value }))}
                  placeholder="e.g. H52.13 — Myopia, bilateral"
                />
              </Field>
              <Field label="Clinician-selected procedure codes">
                <textarea
                  value={draft.procedureCodes}
                  onChange={(e) => setDraft((d) => ({ ...d, procedureCodes: e.target.value }))}
                  placeholder="For manual billing handoff"
                />
              </Field>
            </div>
          </section>
        </div>
      </div>
      {phraseTarget && (
        <QuickPhraseDialog
          key={phraseTarget}
          target={phraseTarget}
          phrases={quickPhrases}
          currentNote={draft.findings[phraseTarget] || ""}
          onCreated={(phrase) => setQuickPhrases((old) => [...old, phrase])}
          onInsert={insertPhrase}
          onClose={closePhrases}
        />
      )}
      {shortcuts && (
        <dialog
          className="modal shortcut-dialog no-print"
          aria-labelledby="exam-shortcuts-title"
          ref={(element) => {
            shortcutsDialog.current = element;
            if (element && !element.open) element.showModal();
          }}
          onCancel={(event) => {
            event.preventDefault();
            closeShortcuts();
          }}
        >
          <h2 id="exam-shortcuts-title">Exam keyboard shortcuts</h2>
          <dl className="shortcut-list">
            <dt>Ctrl / Cmd + S</dt>
            <dd>Save the draft. Signing remains a separate review.</dd>
            <dt>Tab / Shift + Tab</dt>
            <dd>Move between entry fields.</dd>
            <dt>↑ / ↓</dt>
            <dd>Step a focused numeric field by the selected increment.</dd>
            <dt>Enter / Shift + Enter</dt>
            <dd>Next / previous field in the manifest refraction grid.</dd>
            <dt>Escape</dt>
            <dd>Close a dialog.</dd>
          </dl>
          <p className="muted-text">
            Enter a numeric value to enable steppers. Blank, Unknown, and Not assessed are preserved
            until you edit them.
          </p>
          <button
            type="button"
            className="button secondary"
            onClick={() => {
              closeShortcuts();
            }}
          >
            Close shortcuts
          </button>
        </dialog>
      )}
      {review && (
        <dialog
          ref={(element) => {
            if (element && !element.open) element.showModal();
          }}
          className="modal"
          aria-labelledby="sign-title"
          onCancel={(event) => {
            event.preventDefault();
            if (!signing) setReview(false);
          }}
        >
          <h2 id="sign-title">Review & sign encounter</h2>
          <p>
            Signing preserves an immutable snapshot. Future corrections are recorded as addenda.
          </p>
          <dl className="review-summary">
            <dt>Chief complaint</dt>
            <dd>{draft.findings.complaint || "Missing"}</dd>
            <dt>Assessment</dt>
            <dd>{draft.findings.assessment || "Missing"}</dd>
            <dt>Plan</dt>
            <dd>{draft.findings.plan || "Missing"}</dd>
          </dl>
          <label className="check">
            <input
              type="checkbox"
              checked={reviewed}
              onChange={(e) => setReviewed(e.target.checked)}
            />{" "}
            I reviewed the patient, laterality, findings, assessment, and plan.
          </label>
          {error && (
            <div role="alert" className="notice error">
              {error}
            </div>
          )}
          <div className="button-group">
            <button
              className="button secondary"
              onClick={() => setReview(false)}
              disabled={signing}
            >
              Continue editing
            </button>
            <button
              className="button primary"
              disabled={!reviewed || signing}
              onClick={() => void sign()}
            >
              {signing ? "Signing…" : "Sign encounter"}
            </button>
          </div>
        </dialog>
      )}
    </>
  );
}
