"use client";
import { useEffect, useRef, useState } from "react";
import { searchSchedulingPatientsAction, quickPatientAction } from "@/app/schedule-actions";
import type { SchedulingPatient } from "@/lib/scheduling/calendar";
import { Field } from "./forms";
export function SchedulingPatientPicker({
  patient,
  onSelect,
}: {
  patient: SchedulingPatient | null;
  onSelect: (p: SchedulingPatient | null) => void;
}) {
  const [query, setQuery] = useState(""),
    [results, setResults] = useState<SchedulingPatient[]>([]),
    [more, setMore] = useState(false),
    [loading, setLoading] = useState(false),
    [error, setError] = useState(""),
    [active, setActive] = useState(-1),
    [newPatient, setNewPatient] = useState(false),
    [saving, setSaving] = useState(false),
    [duplicateChecked, setDuplicateChecked] = useState(false);
  const search = useRef<HTMLInputElement>(null),
    dialog = useRef<HTMLDialogElement>(null),
    newButton = useRef<HTMLButtonElement>(null),
    sequence = useRef(0),
    newPatientForm = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const id = ++sequence.current;
    setActive(-1);
    if (query.trim().length < 2) {
      setResults([]);
      setMore(false);
      setLoading(false);
      return;
    }
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const response = await searchSchedulingPatientsAction(query);
        if (id !== sequence.current) return;
        setLoading(false);
        setResults(response.patients || []);
        setMore(response.more);
        setError(response.ok ? "" : response.error || "Search unavailable.");
      } catch {
        if (id === sequence.current) {
          setLoading(false);
          setError("Patient search is unavailable. Retry when connected.");
        }
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    if (newPatient) {
      newPatientForm.current?.reset();
      dialog.current?.showModal();
    }
  }, [newPatient]);
  function choose(p: SchedulingPatient) {
    onSelect(p);
    setQuery("");
    setResults([]);
  }
  function close() {
    dialog.current?.close();
    setNewPatient(false);
    newButton.current?.focus({ preventScroll: true });
  }
  return (
    <div className="scheduling-patient-picker">
      {patient ? (
        <div className="selected-scheduling-patient">
          <strong>
            {patient.firstName} {patient.lastName}
          </strong>
          <p>
            DOB {patient.dateOfBirth} · {patient.mrn}
          </p>
          <p>{patient.phone || "No phone recorded"}</p>
          <button
            type="button"
            className="button secondary small"
            onClick={() => {
              onSelect(null);
              setTimeout(() => search.current?.focus(), 0);
            }}
          >
            Change patient
          </button>
        </div>
      ) : (
        <>
          <Field
            label="Find patient"
            hint="Name, MRN, date of birth (YYYY-MM-DD), or phone. Verify DOB before selecting."
          >
            <input
              ref={search}
              type="search"
              autoComplete="off"
              role="combobox"
              aria-expanded={results.length > 0}
              aria-controls="scheduling-patient-results"
              aria-autocomplete="list"
              aria-activedescendant={active >= 0 ? `scheduling-patient-${active}` : undefined}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setActive((i) => Math.min(i + 1, results.length - 1));
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setActive((i) => Math.max(i - 1, 0));
                }
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (results[active]) choose(results[active]);
                }
                if (e.key === "Escape") {
                  setQuery("");
                  setResults([]);
                }
              }}
            />
          </Field>
          <p className="sr-only" aria-live="polite">
            {loading ? "Searching patients" : `${results.length} patients found`}
          </p>
          {loading && <p className="muted-text">Searching…</p>}
          {results.length > 0 && (
            <ul
              id="scheduling-patient-results"
              role="listbox"
              aria-label="Patient matches"
              className="scheduling-patient-results"
            >
              {results.map((p, i) => (
                <li key={p.id} role="presentation">
                  <button
                    type="button"
                    id={`scheduling-patient-${i}`}
                    role="option"
                    aria-selected={active === i}
                    onClick={() => choose(p)}
                  >
                    <strong>
                      {p.lastName}, {p.firstName}
                    </strong>
                    <span>
                      DOB {p.dateOfBirth} · {p.mrn}
                    </span>
                    <small>{p.phone || "Phone not recorded"}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!loading && query.trim().length >= 2 && !results.length && !error && (
            <p className="muted-text">
              No matching patients. Check spelling or create a new record.
            </p>
          )}
          {more && (
            <p className="muted-text">
              More matches exist. Add a name, DOB, or more phone digits to narrow the search.
            </p>
          )}
          <button
            type="button"
            className="button secondary"
            ref={newButton}
            onClick={() => {
              setNewPatient(true);
              setError("");
              setDuplicateChecked(false);
            }}
          >
            New patient
          </button>
        </>
      )}
      {error && !newPatient && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      <dialog
        className="modal"
        ref={dialog}
        aria-label="New patient for scheduling"
        onCancel={(e) => {
          e.preventDefault();
          if (!saving) close();
        }}
      >
        <h2>New patient</h2>
        <p>
          Create the patient record and return to this booking. Verify name and DOB with the caller.
        </p>
        <form
          ref={newPatientForm}
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            setSaving(true);
            setError("");
            try {
              const response = await quickPatientAction({
                ...Object.fromEntries(form),
                duplicateChecked,
              });
              if (!response.ok || !response.patient) {
                setError(response.error || "Patient could not be created.");
                return;
              }
              choose(response.patient);
              close();
            } catch {
              setError(
                "Connection interrupted. Search for the patient before trying again to avoid a duplicate.",
              );
            } finally {
              setSaving(false);
            }
          }}
        >
          <fieldset disabled={saving} className="form-fields stack">
            <div className="form-grid">
              <Field label="First name">
                <input name="firstName" required maxLength={100} />
              </Field>
              <Field label="Last name">
                <input name="lastName" required maxLength={100} />
              </Field>
            </div>
            <Field label="Date of birth">
              <input
                name="dateOfBirth"
                type="date"
                required
                max={new Date().toISOString().slice(0, 10)}
              />
            </Field>
            <Field label="Phone">
              <input name="phone" type="tel" placeholder="+12085550123" maxLength={50} />
            </Field>
            <Field label="Email">
              <input name="email" type="email" />
            </Field>
            <label className="check">
              <input
                type="checkbox"
                required
                checked={duplicateChecked}
                onChange={(e) => setDuplicateChecked(e.target.checked)}
              />
              I searched for an existing record and verified the caller’s identity details.
            </label>
            {error && (
              <p role="alert" className="notice error">
                {error}
              </p>
            )}
            <div className="button-group">
              <button type="button" className="button secondary" onClick={close}>
                Cancel
              </button>
              <button className="button primary" disabled={!duplicateChecked || saving}>
                {saving ? "Creating…" : "Create patient and continue"}
              </button>
            </div>
          </fieldset>
        </form>
      </dialog>
    </div>
  );
}
