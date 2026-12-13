"use client";
import Link from "next/link";
import { useState } from "react";
import type { IntakeWorkspace, AppointmentEvidence } from "@/lib/intake/service";
import { intakeFields, reportText, suggestedHistory } from "@/lib/intake/contract";
import { summarizeHistory, type HistoryKey } from "@/lib/patient-history";
import { recordStamp } from "@/lib/format";
import { IntakeForm } from "./intake-form";
import { IntakeHistoryValue } from "./intake-history-value";
import { Field } from "./forms";
export function IntakeStaff({ w, field }: { w: IntakeWorkspace; field?: string }) {
  const s = w.selected,
    base = `/patients/${w.patient.id}/intake`,
    selectedField = s?.pending.includes(field ?? "") ? field! : (s?.pending[0] ?? "");
  return (
    <div className="stack">
      <p>
        <Link href="/intake">Patient intake inbox</Link> ·{" "}
        <Link href={`/patients/${w.patient.id}`}>Patient record</Link>
      </p>
      <section className="card padded stack">
        <h2>Patient submissions · {w.rows.length}</h2>
        {!w.rows.length && <p>No submissions available for this role.</p>}
        {w.rows.map((r) => (
          <Link key={r.id} href={`${base}?submission=${r.id}`}>
            {r.kind === "CONTACT" ? "Contact request" : "Health questionnaire"} ·{" "}
            {recordStamp(r.createdAt)}
          </Link>
        ))}
      </section>
      {s && (
        <section className="card padded stack" aria-label="Intake reconciliation">
          <div>
            <p className="eyebrow">
              Original patient submission · {s.submission.kind.toLowerCase()}
            </p>
            <h2>
              {s.status === "SUPERSEDED"
                ? "Superseded submission"
                : s.status === "COMPLETE"
                  ? "Staff review complete"
                  : "Awaiting staff reconciliation"}
            </h2>
            <p>
              Submitted by {s.submission.actorName} · {recordStamp(s.submission.createdAt)} · Form
              version {(s.submission.formSnapshot as { schemaVersion: number }).schemaVersion}
            </p>
            {s.submission.appointmentSnapshot ? (
              <p>
                Original visit:{" "}
                {recordStamp((s.submission.appointmentSnapshot as AppointmentEvidence).startsAt)} ·{" "}
                {(s.submission.appointmentSnapshot as AppointmentEvidence).provider}. Current visit
                status: {s.appointment?.status.toLowerCase() ?? "unavailable"}.
              </p>
            ) : (
              <p>General intake — no visit linked.</p>
            )}
          </div>
          {s.appointment && (
            <p>
              Current visit: {recordStamp(s.appointment.startsAt)} · {s.appointment.provider} ·{" "}
              {s.appointment.location} · {s.appointment.status.toLowerCase()} · version{" "}
              {s.appointment.version}.
            </p>
          )}
          {s.appointment &&
            (s.submission.appointmentSnapshot as AppointmentEvidence | null)?.version !==
              s.appointment.version && (
              <p className="notice">
                The visit changed after submission. Review the original and current context;
                reconciliation does not change the appointment.
              </p>
            )}
          <p className="notice">
            Patient responses remain unverified proposals until reconciled. Each acceptance records
            an attributed chart revision; reviewed / keep, reject and defer do not change chart
            values.
          </p>
          {s.child && (
            <p>
              Review the <Link href={`${base}?submission=${s.child.id}`}>newer correction</Link>.
              Earlier chart changes and review evidence remain retained.
            </p>
          )}
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Field</th>
                  <th>Original patient response</th>
                  <th>Review status</th>
                </tr>
              </thead>
              <tbody>
                {s.fields.map((k) => {
                  const v = (s.submission.data as Record<string, unknown>)[k];
                  return (
                    <tr key={k}>
                      <td>{intakeFields[k as keyof typeof intakeFields]}</td>
                      <td>
                        <p className="preserve">{reportText(v) || "Blank / removal proposed"}</p>
                      </td>
                      <td>
                        {s.done.includes(k) ? (
                          "Reviewed"
                        ) : s.status === "SUPERSEDED" ? (
                          "Superseded"
                        ) : (
                          <Link
                            href={`${base}?submission=${s.submission.id}&field=${k}#intake-field-review`}
                          >
                            Review this field
                          </Link>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {s.status === "PENDING" && selectedField && (
            <IntakeFieldReview
              key={`${s.submission.id}:${s.version}:${selectedField}`}
              w={w}
              field={selectedField}
            />
          )}
          <details className="subcard padded">
            <summary>Attributed intake review history · {s.reviews.length}</summary>
            {s.reviews.map((r) => (
              <div key={r.id} className="subcard padded">
                <strong>
                  {intakeFields[r.field as keyof typeof intakeFields]} · {r.decision.toLowerCase()}{" "}
                  · {r.actorName}
                </strong>
                <p>{recordStamp(r.createdAt)}</p>
                <p className="preserve">{r.note}</p>
                {r.detailsRevisionId && <p>Patient details revision: {r.detailsRevisionId}</p>}
                {r.historyRevisionId && <p>Clinical history revision: {r.historyRevisionId}</p>}
              </div>
            ))}
          </details>
        </section>
      )}
    </div>
  );
}
function IntakeFieldReview({ w, field }: { w: IntakeWorkspace; field: string }) {
  const s = w.selected!,
    contact = s.submission.kind === "CONTACT",
    proposed = (s.submission.data as Record<string, unknown>)[field],
    current = contact
      ? s.details[field as "phone" | "email"]
      : field === "visitReason"
        ? null
        : s.history![field as HistoryKey],
    initial = contact
      ? proposed
      : field === "visitReason"
        ? null
        : suggestedHistory(field as HistoryKey, current as never, proposed),
    [decision, setDecision] = useState("KEEP"),
    [after, setAfter] = useState<unknown>(initial);
  return (
    <section
      id="intake-field-review"
      className="subcard padded stack"
      aria-label="Review selected intake field"
    >
      <h3>Review {intakeFields[field as keyof typeof intakeFields]}</h3>
      <div className="form-grid">
        <div>
          <strong>Original patient report</strong>
          <p className="preserve">{reportText(proposed) || "Blank / removal proposed"}</p>
        </div>
        <div>
          <strong>Current chart value</strong>
          <p className="preserve">
            {current === null
              ? "Visit reason is not automatically written to an exam."
              : contact
                ? String(current) || "Blank"
                : summarizeHistory(field as HistoryKey, current as never)}
          </p>
        </div>
      </div>
      <IntakeForm
        mode="STAFF"
        submit="Record field reconciliation"
        payload={(fd) => ({
          patientId: w.patient.id,
          submissionId: s.submission.id,
          version: s.version,
          basisFingerprint: s.basisFingerprint,
          field,
          decision,
          after: decision === "ACCEPT" ? after : null,
          identityVerified: fd.get("identityVerified") === "on",
          note: String(fd.get("note") ?? ""),
        })}
      >
        <Field label="Field decision">
          <select value={decision} onChange={(e) => setDecision(e.target.value)}>
            <option value="KEEP">Reviewed / keep current — no chart change</option>
            <option value="REJECT">Reject proposal — no chart change</option>
            <option value="DEFER">Defer — staff review remains pending</option>
            {field !== "visitReason" && (
              <option value="ACCEPT">Accept explicitly reconciled value into chart</option>
            )}
          </select>
        </Field>
        {decision === "ACCEPT" &&
          (contact ? (
            <>
              <Field label="Verified reconciled contact value">
                <input
                  type={field === "email" ? "email" : "text"}
                  maxLength={field === "phone" ? 50 : 320}
                  value={String(after ?? "")}
                  onChange={(e) => setAfter(e.target.value)}
                />
              </Field>
              <label className="check">
                <input name="identityVerified" type="checkbox" required />I verified the patient and
                the new contact information.
              </label>
              <p>
                Contact changes update the patient details version. Existing portal access will
                require practice reverification.{" "}
                {w.canPortal && (
                  <Link href={`/patients/${w.patient.id}/portal`}>
                    Manage verified portal access
                  </Link>
                )}
              </p>
            </>
          ) : (
            <IntakeHistoryValue field={field} value={after} onChange={setAfter} />
          ))}
        <Field label="Staff reconciliation note">
          <textarea name="note" required minLength={3} maxLength={2000} />
        </Field>
      </IntakeForm>
      <p>
        Reviewing a reported medication or history does not prescribe, discontinue medication,
        create a clinical problem or edit signed exams.
      </p>
    </section>
  );
}
