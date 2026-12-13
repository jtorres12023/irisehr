"use client";
import { useEffect, useId, useRef } from "react";
import type { PhraseTarget } from "@/lib/exam-entry";
export function ExamNote({
  target,
  label,
  value,
  onChange,
  placeholder,
  prior,
  onPhrases,
  undo,
}: {
  target: PhraseTarget;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  prior?: string;
  onPhrases: (target: PhraseTarget, opener: HTMLButtonElement) => void;
  undo?: { available: boolean; run: () => void };
}) {
  const id = useId(),
    textarea = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const element = textarea.current;
    if (element) {
      element.style.height = "auto";
      element.style.height = `${Math.max(64, Math.min(element.scrollHeight, 320))}px`;
    }
  }, [value]);
  return (
    <div className="exam-note">
      <div className="exam-note-label">
        <label htmlFor={id}>{label}</label>
        <div>
          {undo && (
            <button
              type="button"
              className="note-tool"
              disabled={!undo.available}
              title={
                undo.available
                  ? "Restore the note before the last phrase insertion"
                  : "The note has changed since insertion; edit the text to remove the phrase."
              }
              onClick={undo.run}
            >
              Undo phrase
            </button>
          )}
          <button
            type="button"
            className="note-tool"
            aria-label={`Quick phrases for ${label}`}
            onClick={(event) => onPhrases(target, event.currentTarget)}
          >
            Phrases
          </button>
        </div>
      </div>
      <textarea
        id={id}
        ref={textarea}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={2}
        placeholder={placeholder}
        maxLength={10000}
      />
      {prior && <span className="prior-note">Prior: {prior}</span>}
    </div>
  );
}
