"use client";
import { useEffect, useRef, useState } from "react";
import { createExamQuickPhraseAction } from "@/app/actions";
import {
  appendQuickPhrase,
  phraseTargets,
  type PhraseTarget,
  type QuickPhrase,
} from "@/lib/exam-entry";
import { Field } from "./forms";
export function QuickPhraseDialog({
  target,
  phrases,
  currentNote,
  onCreated,
  onInsert,
  onClose,
}: {
  target: PhraseTarget;
  phrases: QuickPhrase[];
  currentNote: string;
  onCreated: (phrase: QuickPhrase) => void;
  onInsert: (phrase: QuickPhrase) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const [label, setLabel] = useState("");
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const available = phrases.filter(
    (phrase) =>
      phrase.target === target &&
      `${phrase.label} ${phrase.text}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
  );
  const choice = phrases.find((phrase) => phrase.id === selected && phrase.target === target);
  const tooLong = !!choice && appendQuickPhrase(currentNote, choice.text).length > 10000;
  function requestClose() {
    if (
      !pending &&
      (!(label.trim() || text.trim()) || window.confirm("Discard the unsaved personal phrase?"))
    ) {
      dialog.current?.close();
      onClose();
    }
  }
  async function create() {
    setPending(true);
    setError("");
    try {
      const result = await createExamQuickPhraseAction({ label, text, target });
      if (!result.phrase) setError(result.error || "The phrase could not be saved.");
      else {
        onCreated(result.phrase);
        setSelected(result.phrase.id);
        setQuery("");
        setLabel("");
        setText("");
      }
    } catch {
      setError("Connection interrupted. Your phrase remains in this dialog. Retry to save it.");
    } finally {
      setPending(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="modal phrase-dialog no-print"
      aria-labelledby="phrase-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
      }}
    >
      <div className="history-section-heading">
        <div>
          <h2 id="phrase-dialog-title">Quick phrases</h2>
          <p className="muted-text">My phrases · {phraseTargets[target]}</p>
        </div>
        <button
          type="button"
          className="button secondary"
          disabled={pending}
          onClick={requestClose}
        >
          Close phrases
        </button>
      </div>
      <Field label="Search my phrases">
        <input value={query} onChange={(event) => setQuery(event.target.value)} autoFocus />
      </Field>
      <div className="phrase-choices" role="group" aria-label="Available phrases">
        {available.length ? (
          available.map((phrase) => (
            <button
              type="button"
              className="phrase-choice"
              aria-pressed={selected === phrase.id}
              key={phrase.id}
              onClick={() => setSelected(phrase.id)}
            >
              {phrase.label}
            </button>
          ))
        ) : (
          <p className="muted-text">No matching phrases. Create your own wording below.</p>
        )}
      </div>
      {choice && (
        <section className="phrase-preview" aria-label="Phrase preview">
          <h3>{choice.label}</h3>
          <p className="preserve">{choice.text}</p>
          <p className="muted-text">
            Appends to {phraseTargets[target].toLowerCase()}; existing text is retained.
          </p>
          {tooLong && (
            <p role="alert">This insertion would exceed the note’s 10,000 character limit.</p>
          )}
          <button
            type="button"
            className="button primary"
            disabled={pending || tooLong}
            onClick={() => {
              if (
                !(label.trim() || text.trim()) ||
                window.confirm(
                  "Discard the unsaved personal phrase and append the selected phrase?",
                )
              ) {
                dialog.current?.close();
                onInsert(choice);
              }
            }}
          >
            Append phrase
          </button>
        </section>
      )}
      <details className="phrase-create">
        <summary>Create a personal phrase</summary>
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <fieldset disabled={pending} className="stack">
            <Field label="Phrase name">
              <input
                value={label}
                onChange={(event) => setLabel(event.target.value)}
                required
                maxLength={80}
              />
            </Field>
            <Field label="Phrase text">
              <textarea
                value={text}
                onChange={(event) => setText(event.target.value)}
                rows={4}
                required
                maxLength={5000}
              />
            </Field>
          </fieldset>
          {error && (
            <div className="notice error" role="alert">
              {error}
            </div>
          )}
          <button className="button secondary" disabled={pending}>
            {pending ? "Saving phrase…" : "Save personal phrase"}
          </button>
        </form>
      </details>
    </dialog>
  );
}
