import { StartingPointHistoryList } from "./objective-starting-point";
import { readPatientHistory, summarizeHistory } from "@/lib/patient-history";
import {
  examFindingGroups,
  noteFields,
  contactFields,
  templates,
  type Findings,
} from "@/lib/clinical";
import { clinicalVisitLabel, importedClinical } from "@/lib/demo/clinical-date";
import { birthDate } from "@/lib/format";
import { RefractionRecords } from "./refraction-records";
import type { RefractionView } from "@/lib/instruments/contract";
export type SignedSnapshot = {
  patient: {
    firstName: string;
    lastName: string;
    dateOfBirth: string;
    mrn: string;
    allergies: string;
    medications: string;
    medicalHistory: string;
    ocularHistory: string;
    history?: unknown;
  };
  encounter: {
    template: string;
    templateVersion: number;
    findings: Findings;
    diagnosis: string;
    procedureCodes: string;
    createdAt: string;
    clinicalOn?: string | null;
    demoImport?: unknown;
  };
  practice: { name: string; address: string };
  signedAt: string;
  signedBy: string;
  refractions?: RefractionView[];
  startingPoints?: import("@/lib/refraction-workflow").StartingPointHistory[];
};
export function SignedChart({ snapshot }: { snapshot: SignedSnapshot }) {
  const { patient, encounter, practice } = snapshot,
    f = encounter.findings;
  return (
    <article className="signed-chart card padded">
      <div className="print-letterhead">
        <div>
          <strong>{practice.name}</strong>
          <p>{practice.address}</p>
        </div>
        <span>SYNTHETIC · NOT FOR PATIENT CARE</span>
      </div>
      <h2>{templates[encounter.template as keyof typeof templates] || encounter.template}</h2>
      <p>
        <strong>
          {patient.firstName} {patient.lastName}
        </strong>{" "}
        · DOB {birthDate(patient.dateOfBirth)} · {patient.mrn}
      </p>
      <div className="signed-meta">
        Exam {clinicalVisitLabel(encounter)} · Template v{encounter.templateVersion}
        <br />
        Signed by {snapshot.signedBy} · {new Date(snapshot.signedAt).toISOString()}
      </div>
      {importedClinical(encounter) && (
        <p role="note">
          Automatically generated fictional clinical history. No human clinical review or historical
          signature is asserted; import and signing timestamps reflect the actual load.
        </p>
      )}
      <StartingPointHistoryList history={snapshot.startingPoints || []} />
      <p>Cylinder convention: {f.cylinderConvention || "Not recorded"}</p>
      <h3 className="signed-section-title">History & reason for visit</h3>
      <dl className="clinical-notes signed-history">
        {Object.entries({
          "Allergies at signing": patient.allergies || "Unknown",
          "Medications at signing": patient.medications || "Not reviewed",
          "Medical history at signing": patient.medicalHistory || "Not documented",
          "Ocular history at signing": patient.ocularHistory || "Not documented",
        }).map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
        {!!patient.history &&
          (["familyHistory", "eyeEvents"] as const).map((key) => (
            <div key={key}>
              <dt>
                {key === "familyHistory"
                  ? "Family history at signing"
                  : "Eye surgeries & injuries at signing"}
              </dt>
              <dd>{summarizeHistory(key, readPatientHistory(patient).sections[key])}</dd>
            </div>
          ))}
        {noteFields.slice(0, 2).map((field) => (
          <div key={field.key}>
            <dt>{field.label}</dt>
            <dd>{f[field.key] || "Not documented"}</dd>
          </div>
        ))}
      </dl>
      <h3 className="signed-section-title">Exam findings</h3>
      <table className="signed-findings">
        <thead>
          <tr>
            <th scope="col">Finding</th>
            <th scope="col">OD · Right</th>
            <th scope="col">OS · Left</th>
          </tr>
        </thead>
        {examFindingGroups.map((group) => (
          <tbody key={group.id}>
            <tr className="signed-finding-group">
              <th scope="rowgroup" colSpan={3}>
                {group.label}
              </th>
            </tr>
            {group.fields.map((field) => (
              <tr key={field.key}>
                <th scope="row">
                  {field.label} <small>({field.unit})</small>
                </th>
                <td>{f[`${field.key}OD`] || "Not documented"}</td>
                <td>{f[`${field.key}OS`] || "Not documented"}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      <p className="muted-text">
        IOP method: {f.iopMethod || "Not documented"} · Measurement time:{" "}
        {f.measuredAt || "Not documented"}
      </p>
      <h3 className="signed-section-title">Assessment & management</h3>
      <dl className="clinical-notes">
        {[
          ...noteFields.slice(2),
          ...(encounter.template === "CONTACT_LENS" ? contactFields : []),
        ].map((field) => (
          <div key={field.key}>
            <dt>{field.label}</dt>
            <dd>{f[field.key] || "Not documented"}</dd>
          </div>
        ))}
        <dt>Diagnosis codes</dt>
        <dd>{encounter.diagnosis || "Not specified"}</dd>
        <dt>Procedure codes</dt>
        <dd>{encounter.procedureCodes || "Not specified"}</dd>
      </dl>
      {!!snapshot.refractions?.length && (
        <section className="stack">
          <h2>Reviewed refractions at signing</h2>
          <RefractionRecords records={snapshot.refractions} />
        </section>
      )}
    </article>
  );
}
