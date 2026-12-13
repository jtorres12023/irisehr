"use client";
import { Field } from "./forms";
export function IntakeHistoryValue({
  field,
  value,
  onChange,
}: {
  field: string;
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  const v = value as {
    text?: string;
    status?: string;
    notes?: string;
    entries?: Record<string, string>[];
  };
  if ("text" in v)
    return (
      <Field label="Reconciled chart text">
        <textarea
          rows={6}
          value={v.text}
          maxLength={10000}
          onChange={(e) => onChange({ ...v, text: e.target.value })}
        />
      </Field>
    );
  const entries = v.entries ?? [],
    fields =
      field === "allergies"
        ? ["substance", "reaction", "severity"]
        : field === "familyHistory"
          ? ["condition", "relative", "notes"]
          : ["kind", "description", "eye", "date", "provider", "notes"],
    options: Record<string, string[]> = {
      severity: ["UNSPECIFIED", "MILD", "MODERATE", "SEVERE"],
      kind: ["SURGERY", "INJURY"],
      eye: ["OD", "OS", "OU", "UNKNOWN"],
    },
    defaults =
      field === "allergies"
        ? { substance: "", reaction: "", severity: "UNSPECIFIED" }
        : field === "familyHistory"
          ? { condition: "", relative: "", notes: "" }
          : { kind: "SURGERY", description: "", eye: "UNKNOWN", date: "", provider: "", notes: "" };
  return (
    <div className="stack">
      <Field label="Reconciled history status">
        <select value={v.status} onChange={(e) => onChange({ ...v, status: e.target.value })}>
          <option value="NOT_REVIEWED">Not reviewed — cannot accept yet</option>
          <option value="UNKNOWN">Patient unsure</option>
          <option value="NONE">None reported — reconcile existing entries/notes explicitly</option>
          <option value="PRESENT">History reported</option>
        </select>
      </Field>
      {entries.map((entry, i) => (
        <fieldset key={i} className="subcard padded stack">
          <legend>Reconciled entry {i + 1}</legend>
          <div className="form-grid">
            {fields.map((key) => (
              <Field key={key} label={`Entry ${i + 1} ${key}`}>
                {options[key] ? (
                  <select
                    value={entry[key]}
                    onChange={(e) =>
                      onChange({
                        ...v,
                        entries: entries.map((r, n) =>
                          n === i ? { ...r, [key]: e.target.value } : r,
                        ),
                      })
                    }
                  >
                    {options[key].map((o) => (
                      <option key={o} value={o}>
                        {o.toLowerCase()}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type={key === "date" ? "date" : "text"}
                    value={entry[key]}
                    maxLength={
                      key === "notes"
                        ? 1000
                        : key === "reaction" || key === "description"
                          ? 500
                          : 300
                    }
                    onChange={(e) =>
                      onChange({
                        ...v,
                        entries: entries.map((r, n) =>
                          n === i ? { ...r, [key]: e.target.value } : r,
                        ),
                      })
                    }
                  />
                )}
              </Field>
            ))}
          </div>
          <button
            type="button"
            className="text-link"
            onClick={() => onChange({ ...v, entries: entries.filter((_, n) => n !== i) })}
          >
            Remove entry {i + 1}
          </button>
        </fieldset>
      ))}
      <button
        type="button"
        className="button secondary"
        disabled={entries.length >= 100}
        onClick={() => onChange({ ...v, status: "PRESENT", entries: [...entries, defaults] })}
      >
        Add reconciled entry
      </button>
      <Field label="Reconciled notes">
        <textarea
          value={v.notes}
          rows={4}
          maxLength={10000}
          onChange={(e) => onChange({ ...v, notes: e.target.value })}
        />
      </Field>
      <p>
        Changing status does not delete existing entries. Reconcile conflicting entries and notes
        explicitly before accepting.
      </p>
    </div>
  );
}
