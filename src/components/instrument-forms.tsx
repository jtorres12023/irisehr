"use client";
import { useActionState, useState } from "react";
import { ActionForm, Field } from "./forms";
import {
  credentialAction,
  acceptInstrumentAction,
  manualRefractionAction,
  type TokenResult,
} from "@/app/instrument-actions";
import { stageLabels } from "@/lib/instruments/contract";

export function CredentialForm({ connectionId }: { connectionId: string }) {
  const [state, submit, pending] = useActionState<TokenResult, FormData>(credentialAction, {});
  return (
    <form action={submit} className="stack">
      <input type="hidden" name="connectionId" value={connectionId} />
      {state.token ? (
        <div className="notice success">
          <strong>Copy this ingest-only token now.</strong>
          <p>
            Expires in 90 days. It will not be shown after leaving this page. Store it in the
            connector’s environment.
          </p>
          <code className="token-value">{state.token}</code>
        </div>
      ) : (
        <button className="button secondary small" disabled={pending}>
          {pending ? "Creating…" : "Create ingest token"}
        </button>
      )}
      {state.error && (
        <p className="notice error" role="alert">
          {state.error}
        </p>
      )}
    </form>
  );
}

export type ReviewEncounterOption = {
  id: string;
  patientId: string;
  version: number;
  label: string;
};
export function ImportReviewForm({
  importId,
  unknownTime,
  encounters,
  patients,
}: {
  importId: string;
  unknownTime: boolean;
  encounters: ReviewEncounterOption[];
  patients: { id: string; label: string }[];
}) {
  const [patientId, setPatientId] = useState("");
  return (
    <ActionForm action={acceptInstrumentAction} label="Accept into encounter" className="stack">
      <input type="hidden" name="importId" value={importId} />
      <Field label="Confirm EHR patient">
        <select
          name="patientId"
          value={patientId}
          onChange={(e) => setPatientId(e.target.value)}
          required
        >
          <option value="">Select the verified patient</option>
          {patients.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Your draft encounter">
        <select name="encounter" required key={patientId} defaultValue="">
          <option value="">Select the verified encounter</option>
          {encounters
            .filter((e) => e.patientId === patientId)
            .map((e) => (
              <option key={e.id} value={`${e.id}|${e.version}`}>
                {e.label} · version {e.version}
              </option>
            ))}
        </select>
      </Field>
      <small>
        Only draft encounters assigned to you are listed. Start one from the patient chart if
        needed. Save open chart edits before accepting an import.
      </small>
      <Field label="Review note">
        <textarea
          name="note"
          rows={3}
          placeholder="Document any identifier differences or relevant context…"
        />
      </Field>
      <label className="check">
        <input name="identityConfirmed" type="checkbox" required /> I verified the source patient,
        encounter, laterality, units, and cylinder convention.
      </label>
      {unknownTime && (
        <label className="check">
          <input name="unknownTimeConfirmed" type="checkbox" required /> I acknowledge that the
          measurement time is unknown; the receipt time will remain separate.
        </label>
      )}
    </ActionForm>
  );
}

function ManualEye({ eye }: { eye: "OD" | "OS" }) {
  const [included, setIncluded] = useState(true);
  return (
    <section className="subcard padded">
      <label className="check">
        <input
          type="checkbox"
          name={`${eye}.include`}
          checked={included}
          onChange={(e) => setIncluded(e.target.checked)}
        />{" "}
        Record {eye} · {eye === "OD" ? "Right" : "Left"} eye
      </label>
      <fieldset disabled={!included} className="stack manual-eye">
        <div className="form-grid">
          <Field label={`${eye} sphere (D)`}>
            <input name={`${eye}.sphere`} required={included} placeholder="Enter power" />
          </Field>
          <Field label={`${eye} cylinder (D)`}>
            <input name={`${eye}.cylinder`} placeholder="Not supplied" />
          </Field>
          <Field label={`${eye} axis (degrees)`}>
            <input name={`${eye}.axis`} type="number" min={0} max={180} step={1} />
          </Field>
          <Field label={`${eye} near add (D)`}>
            <input name={`${eye}.add`} />
          </Field>
          <Field label={`${eye} visual acuity`}>
            <input name={`${eye}.vaValue`} />
          </Field>
          <Field label={`${eye} acuity notation`}>
            <select name={`${eye}.vaNotation`}>
              <option value="SNELLEN_FT">Snellen · feet</option>
              <option value="SNELLEN_M">Snellen · meters</option>
              <option value="DECIMAL">Decimal</option>
              <option value="LOGMAR">logMAR</option>
              <option value="TEXT">Other / text</option>
            </select>
          </Field>
        </div>
        <details>
          <summary>Prism measurements</summary>
          <div className="form-grid">
            <Field label={`${eye} horizontal prism (prism D)`}>
              <input name={`${eye}.prismHorizontal`} />
            </Field>
            <Field label={`${eye} horizontal base`}>
              <select name={`${eye}.prismHorizontalBase`}>
                <option value="IN">Base in</option>
                <option value="OUT">Base out</option>
              </select>
            </Field>
            <Field label={`${eye} vertical prism (prism D)`}>
              <input name={`${eye}.prismVertical`} />
            </Field>
            <Field label={`${eye} vertical base`}>
              <select name={`${eye}.prismVerticalBase`}>
                <option value="UP">Base up</option>
                <option value="DOWN">Base down</option>
              </select>
            </Field>
          </div>
        </details>
      </fieldset>
    </section>
  );
}

export function ManualRefractionForm({
  patientId,
  encounterId,
  version,
}: {
  patientId: string;
  encounterId: string;
  version: number;
}) {
  return (
    <ActionForm
      action={manualRefractionAction}
      label="Record reviewed refraction"
      className="stack"
    >
      <input type="hidden" name="patientId" value={patientId} />
      <input type="hidden" name="encounterId" value={encounterId} />
      <input type="hidden" name="expectedVersion" value={version} />
      <div className="form-grid">
        <Field label="Refraction stage">
          <select name="stage">
            {Object.entries(stageLabels).map(([key, label]) => (
              <option value={key} key={key}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Cylinder convention">
          <select name="cylinderConvention">
            <option value="MINUS">Minus cylinder</option>
            <option value="PLUS">Plus cylinder</option>
          </select>
        </Field>
      </div>
      <Field label="Measurement time (UTC, leave empty if unknown)">
        <input name="measuredAt" type="datetime-local" />
      </Field>
      <label className="check">
        <input type="checkbox" name="unknownTimeConfirmed" /> Measurement time is unknown. Do not
        substitute the record creation time.
      </label>
      <div className="form-grid">
        <ManualEye eye="OD" />
        <ManualEye eye="OS" />
      </div>
      <div className="form-grid">
        <Field label="Distance binocular PD (mm)">
          <input name="distancePdMm" />
        </Field>
        <Field label="Near binocular PD (mm)">
          <input name="nearPdMm" />
        </Field>
      </div>
      <Field label="Measurement notes">
        <textarea name="notes" />
      </Field>
      <label className="check">
        <input type="checkbox" required /> I reviewed these readings. They will be retained as a
        separate, permanent measurement record.
      </label>
    </ActionForm>
  );
}
