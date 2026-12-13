"use client";

import { PrescriptionHandoff } from "./prescription-handoff";
import type { PrescriptionExamSource, ExamSource } from "@/lib/refraction-workflow";
import type { Findings } from "@/lib/clinical";
import {
  Children,
  cloneElement,
  isValidElement,
  useActionState,
  useId,
  useState,
  type ReactNode,
} from "react";
import type { Result } from "@/lib/clinical";
import { prescriptionAction } from "@/app/actions";

export function ActionForm({
  action,
  children,
  label = "Save",
  className = "",
  success = "Saved successfully.",
  variant = "primary",
}: {
  action: (state: Result, form: FormData) => Promise<Result>;
  children: ReactNode;
  label?: string;
  className?: string;
  success?: string;
  variant?: string;
}) {
  const [state, submit, pending] = useActionState(action, {});
  return (
    <form action={submit} className={className}>
      <fieldset disabled={pending} className="form-fields">
        {children}
      </fieldset>
      {state.error && (
        <div className="notice error" role="alert">
          {state.error}
        </div>
      )}
      {state.ok && (
        <div className="notice success" role="status">
          {success}
        </div>
      )}
      <button className={`button ${variant}`} disabled={pending} type="submit">
        {pending ? "Saving…" : label}
      </button>
    </form>
  );
}

export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {Children.toArray(children).map((child, i) =>
        i === 0 && isValidElement<{ id?: string; "aria-describedby"?: string }>(child)
          ? cloneElement(child, { id, "aria-describedby": hint ? `${id}-hint` : undefined })
          : child,
      )}
      {hint && <small id={`${id}-hint`}>{hint}</small>}
    </div>
  );
}

export function PrescriptionForm({
  patients,
  patientId,
  examSource,
}: {
  patients: { id: string; firstName: string; lastName: string }[];
  patientId?: string;
  examSource?: PrescriptionExamSource;
}) {
  const [kind, setKind] = useState("SPECTACLE");
  const [rxValues, setRxValues] = useState<Findings>({});
  const [handoff, setHandoff] = useState<ExamSource | null>(null);
  const [handoffReviewed, setHandoffReviewed] = useState(false);
  const expiry = new Date();
  expiry.setUTCFullYear(expiry.getUTCFullYear() + 1);
  expiry.setUTCDate(expiry.getUTCDate() + 1);
  return (
    <ActionForm action={prescriptionAction} label="Issue final prescription" className="stack">
      {examSource && (
        <PrescriptionHandoff
          source={examSource}
          values={rxValues}
          onCopy={(values, evidence) => {
            setRxValues((old) => ({ ...old, ...values }));
            setHandoff(evidence);
            setHandoffReviewed(false);
          }}
        />
      )}
      {handoff && (
        <>
          <input
            type="hidden"
            name="examSource"
            value={JSON.stringify({ ...handoff, reviewed: handoffReviewed })}
          />
          <label className="check">
            <input
              type="checkbox"
              required
              checked={handoffReviewed}
              onChange={(e) => setHandoffReviewed(e.target.checked)}
            />
            I reviewed the final prescription against exam version {handoff.version}, including any
            adjustments after copying.
          </label>
        </>
      )}
      <div className="form-grid">
        <Field label="Patient">
          <select name="patientId" defaultValue={patientId} required disabled={!!examSource}>
            <option value="">Choose a patient</option>
            {patients.map((p) => (
              <option key={p.id} value={p.id}>
                {p.lastName}, {p.firstName}
              </option>
            ))}
          </select>
        </Field>
        {examSource && <input type="hidden" name="patientId" value={examSource.patientId} />}
        <Field label="Prescription type">
          <select
            name="kind"
            disabled={!!examSource}
            value={kind}
            onChange={(e) => setKind(e.target.value)}
          >
            <option value="SPECTACLE">Spectacle</option>
            <option value="CONTACT_LENS">Contact lens — finalized fitting</option>
          </select>
        </Field>
      </div>
      {examSource && <input type="hidden" name="kind" value="SPECTACLE" />}
      <div className="notice">
        Final prescriptions are permanent records. Review both eyes before issuing. Trial lenses
        belong in the encounter.
      </div>
      <div className="table-scroll">
        <table className="rx-table">
          <thead>
            <tr>
              <th>Eye</th>
              <th>Sphere / power</th>
              <th>Cylinder</th>
              <th>Axis</th>
              <th>Add</th>
            </tr>
          </thead>
          <tbody>
            {["OD", "OS"].map((eye) => (
              <tr key={eye}>
                <th>{eye}</th>
                {["sphere", "cylinder", "axis", "add"].map((key) => (
                  <td key={key}>
                    <input
                      aria-label={`${eye} ${key}`}
                      name={`${eye}.${key}`}
                      value={rxValues[`${eye}.${key}`] || ""}
                      onChange={(e) => {
                        setRxValues((old) => ({ ...old, [`${eye}.${key}`]: e.target.value }));
                        setHandoffReviewed(false);
                      }}
                      placeholder={key === "axis" ? "180" : "+0.00"}
                      required={key === "sphere"}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {kind === "CONTACT_LENS" && (
        <div className="form-grid">
          {["OD", "OS"].map((eye) => (
            <section className="subcard stack" key={eye}>
              <h3>{eye} · Contact lens</h3>
              <Field label="Manufacturer / brand">
                <input name={`${eye}.brand`} required />
              </Field>
              <div className="form-grid">
                <Field label="Base curve (mm)">
                  <input name={`${eye}.baseCurve`} required />
                </Field>
                <Field label="Diameter (mm)">
                  <input name={`${eye}.diameter`} required />
                </Field>
              </div>
            </section>
          ))}
        </div>
      )}
      <div className="form-grid">
        <Field label="Expiration date">
          <input
            name="expiresAt"
            type="date"
            defaultValue={expiry.toISOString().slice(0, 10)}
            required
          />
        </Field>
        <Field label="Medical reason for shortened validity">
          <input
            name="medicalReason"
            placeholder="Required for contact lens validity under one year"
          />
        </Field>
      </div>
      <Field label="Instructions">
        <textarea name="notes" rows={3} />
      </Field>
      <label className="check">
        <input type="checkbox" required /> I reviewed this final prescription and completed the
        relevant examination or fitting.
      </label>
    </ActionForm>
  );
}

export function PrintButton() {
  return (
    <button className="button secondary no-print" onClick={() => window.print()}>
      Print / save as PDF
    </button>
  );
}
