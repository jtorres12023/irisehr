import type { ClinicalSnapshot } from "@/lib/clinical-portal/contract";
export function ClinicalDocumentCopy({ s }: { s: ClinicalSnapshot }) {
  return (
    <div className="stack">
      <h3>{s.content?.title ?? "Issued prescription"}</h3>
      <p>
        {s.practice.name} · {s.practice.address}
      </p>
      <p>
        {s.patient.firstName} {s.patient.lastName} · DOB {s.patient.dateOfBirth.slice(0, 10)} ·{" "}
        {s.patient.mrn}
      </p>
      <p>
        Clinician: {s.provider}
        {s.visitOn ? ` · Visit ${s.visitOn}` : ""}
      </p>
      {s.content && (
        <>
          {[
            ["Summary", s.content.summary],
            ["Plan", s.content.plan],
            ["Follow-up", s.content.followUp],
          ].map(([label, value]) => (
            <div key={label}>
              <strong>{label}</strong>
              <p className="preserve-whitespace">{value || "—"}</p>
            </div>
          ))}
        </>
      )}
      {s.prescription && (
        <>
          <p>
            {s.prescription.kind} · Issued {s.prescription.issuedAt.slice(0, 10)} · Expires{" "}
            {s.prescription.expiresAt.slice(0, 10)}
          </p>
          {(["OD", "OS"] as const).map((eye) => (
            <div key={eye}>
              <strong>{eye === "OD" ? "Right eye (OD)" : "Left eye (OS)"}</strong>
              <dl>
                {Object.entries(s.prescription!.parameters[eye]).map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v || "—"}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
          <p>Instructions: {s.prescription.parameters.notes || "—"}</p>
          <p>Medical expiration reason: {s.prescription.medicalReason || "—"}</p>
        </>
      )}
    </div>
  );
}
