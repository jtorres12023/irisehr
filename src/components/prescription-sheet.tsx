import Link from "next/link";
import { birthDate, date } from "@/lib/format";
export type EyeRx = {
  sphere: string;
  cylinder: string;
  axis: string;
  add: string;
  brand: string;
  baseCurve: string;
  diameter: string;
};
export type PrintedRx = {
  id: string;
  kind: string;
  state: string;
  parameters: unknown;
  issuedSnapshot: unknown;
  issuedAt: Date;
  expiresAt: Date;
  providerName: string;
  medicalReason: string;
  release: { outcome: string; releasedAt: string } | null;
};
export function PrescriptionSheet({
  rx,
  outgoing,
  incoming,
  handoff = false,
  timezone = "America/Boise",
}: {
  rx: PrintedRx;
  outgoing?: {
    reason?: string;
    actorName?: string;
    createdAt?: string;
    replacementId: string | null;
  };
  incoming?: { prescriptionId: string };
  handoff?: boolean;
  timezone?: string;
}) {
  const snapshot = rx.issuedSnapshot as {
    patient: { firstName: string; lastName: string; dateOfBirth: string; mrn: string };
    practice: { name: string; address: string };
  };
  const p = rx.parameters as { OD: EyeRx; OS: EyeRx; notes: string };
  return (
    <article className="card padded prescription-sheet">
      <div className="print-letterhead">
        <div>
          <h2>{snapshot.practice.name}</h2>
          <p>{snapshot.practice.address}</p>
        </div>
        <strong className="rx-symbol">℞</strong>
      </div>
      <p className="notice">SYNTHETIC DEVELOPMENT RECORD · NOT FOR PATIENT CARE</p>
      <section className="notice" aria-label="Prescription status">
        <strong>{rx.state}</strong>
        <p>
          Final prescription ·{" "}
          {rx.release
            ? `Paper release recorded: ${rx.release.outcome.toLowerCase()} · ${rx.release.releasedAt}`
            : "Paper release pending"}
        </p>
        {outgoing && (
          <>
            {outgoing.reason && (
              <p>
                {outgoing.reason} · {outgoing.actorName} · {outgoing.createdAt}
              </p>
            )}
            {outgoing.replacementId && (
              <Link
                href={
                  handoff
                    ? `/prescriptions/${outgoing.replacementId}/release`
                    : `/prescriptions/${outgoing.replacementId}`
                }
              >
                Open replacement prescription · {outgoing.replacementId}
              </Link>
            )}
          </>
        )}
        {incoming && (
          <p>
            Replaces{" "}
            <Link href={`/prescriptions/${incoming.prescriptionId}`}>
              {incoming.prescriptionId}
            </Link>
          </p>
        )}
        {rx.state !== "CURRENT" && (
          <p>Historical record. Do not use this copy as a current prescription.</p>
        )}
      </section>
      <h2>
        {snapshot.patient.firstName} {snapshot.patient.lastName}
      </h2>
      <p>
        DOB {birthDate(snapshot.patient.dateOfBirth)} · {snapshot.patient.mrn}
      </p>
      <div className="details-grid">
        <div>
          <dt>Issued</dt>
          <dd>{date(rx.issuedAt, timezone)}</dd>
        </div>
        <div>
          <dt>Expires</dt>
          <dd>{birthDate(rx.expiresAt)}</dd>
        </div>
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
            {(["OD", "OS"] as const).map((eye) => (
              <tr key={eye}>
                <th>{eye}</th>
                <td>{p[eye].sphere}</td>
                <td>{p[eye].cylinder || "—"}</td>
                <td>{p[eye].axis || "—"}</td>
                <td>{p[eye].add || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rx.kind === "CONTACT_LENS" && (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Eye</th>
                <th>Manufacturer / brand</th>
                <th>BC (mm)</th>
                <th>DIA (mm)</th>
              </tr>
            </thead>
            <tbody>
              {(["OD", "OS"] as const).map((eye) => (
                <tr key={eye}>
                  <th>{eye}</th>
                  <td>{p[eye].brand}</td>
                  <td>{p[eye].baseCurve}</td>
                  <td>{p[eye].diameter}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="preserve">{p.notes || "No additional instructions."}</p>
      {rx.medicalReason && <p>Reason for shortened validity: {rx.medicalReason}</p>}
      <div className="provider-signature">
        <strong>{rx.providerName}</strong>
        <p>Fictional practice record · Development use only</p>
        <small>Record {rx.id}</small>
      </div>
      {rx.state === "CURRENT" && !rx.release && (
        <div className="paper-ack">
          <h3>Paper prescription receipt</h3>
          <p>I confirm that I received a copy of this prescription.</p>
          <p>Patient / representative signature: __________________________</p>
          <p>Date: ___________________</p>
        </div>
      )}
    </article>
  );
}
