"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { PortalIntakeWorkspace, AppointmentEvidence } from "@/lib/intake/service";
import { intakeFields, reportText } from "@/lib/intake/contract";
import { historyKeys, historyLabels } from "@/lib/patient-history";
import { recordStamp } from "@/lib/format";
import { IntakeForm } from "./intake-form";
import { Field } from "./forms";
export function IntakePortal({
  w,
  kind,
  correctionId,
  submittedId,
}: {
  w: PortalIntakeWorkspace;
  kind: "CONTACT" | "HISTORY";
  correctionId?: string;
  submittedId?: string;
}) {
  const router = useRouter(),
    parent = w.submissions.find((s) => s.id === correctionId),
    old = parent?.data as Record<string, unknown> | undefined,
    [appointment, setAppointment] = useState(parent?.appointmentId ?? ""),
    [phoneSelected, setPhoneSelected] = useState(!!old && Object.hasOwn(old, "phone")),
    [emailSelected, setEmailSelected] = useState(!!old && Object.hasOwn(old, "email")),
    get = (fd: FormData, key: string) => String(fd.get(key) ?? ""),
    blocked = !!parent?.appointmentId && !w.appointments.some((a) => a.id === parent.appointmentId);
  return (
    <div className="stack">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Adult self access</p>
          <h1>Previsit intake</h1>
          <p>{w.name}</p>
        </div>
        <Link className="button secondary" href="/portal">
          Billing account
        </Link>
      </div>
      <nav className="button-group" aria-label="Intake forms">
        <Link className="button secondary" href="/portal/intake?kind=HISTORY">
          Health questionnaire
        </Link>
        <Link className="button secondary" href="/portal/intake?kind=CONTACT">
          Contact correction request
        </Link>
      </nav>
      {submittedId && w.submissions.some((s) => s.id === submittedId) && (
        <p className="notice" role="status">
          Your original responses are saved for staff review. Review progress is shown below.
        </p>
      )}
      <details className="card padded" open={!submittedId || !!parent}>
        <summary>
          {parent
            ? "Correct an earlier submission"
            : kind === "HISTORY"
              ? "Health questionnaire"
              : "Propose a contact correction"}
        </summary>
        <p className="notice">
          Your original responses are retained for staff review. Submitting does not update your
          chart, verify new contact information or change an appointment.
        </p>
        {parent && (
          <p>
            Correcting the submission from {recordStamp(parent.createdAt)}. Earlier responses and
            any staff actions remain in history.{" "}
            <Link href={`/portal/intake?kind=${kind}`}>Start a separate submission</Link>
          </p>
        )}
        {blocked ? (
          <p>
            The earlier visit is no longer available for previsit correction. Start a separate
            general submission or contact the practice.
          </p>
        ) : (
          <IntakeForm
            mode="PATIENT"
            submit="Submit for staff review"
            onSuccess={(id) => router.push(`/portal/intake?kind=${kind}&submitted=${id}`)}
            payload={(fd) => ({
              kind,
              appointmentId: appointment,
              appointmentVersion: w.appointments.find((a) => a.id === appointment)?.version ?? 0,
              supersedesId: parent?.id ?? "",
              data:
                kind === "CONTACT"
                  ? {
                      ...(phoneSelected ? { phone: get(fd, "phone") } : {}),
                      ...(emailSelected ? { email: get(fd, "email") } : {}),
                    }
                  : {
                      visitReason: get(fd, "visitReason"),
                      ...Object.fromEntries(
                        historyKeys.map((k) => [
                          k,
                          { answer: get(fd, `${k}.answer`), text: get(fd, `${k}.text`) },
                        ]),
                      ),
                    },
            })}
          >
            <Field label="Visit for this intake">
              <select
                value={appointment}
                disabled={!!parent}
                onChange={(e) => setAppointment(e.target.value)}
              >
                <option value="">General intake — no visit linked</option>
                {w.appointments.map((a) => (
                  <option key={a.id} value={a.id}>
                    {recordStamp(a.startsAt)} · {a.provider} · {a.location}
                  </option>
                ))}
              </select>
            </Field>
            {kind === "CONTACT" ? (
              <>
                <p>
                  Choose only the contact fields you want staff to review. Name and birth date
                  corrections require the practice's identity workflow.
                </p>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={phoneSelected}
                    onChange={(e) => setPhoneSelected(e.target.checked)}
                  />
                  Propose a phone change
                </label>
                {phoneSelected && (
                  <Field label="Proposed phone">
                    <input
                      name="phone"
                      maxLength={50}
                      defaultValue={String(old?.phone ?? w.phone)}
                    />
                  </Field>
                )}
                <label className="check">
                  <input
                    type="checkbox"
                    checked={emailSelected}
                    onChange={(e) => setEmailSelected(e.target.checked)}
                  />
                  Propose an email change
                </label>
                {emailSelected && (
                  <Field label="Proposed email">
                    <input name="email" type="email" defaultValue={String(old?.email ?? w.email)} />
                  </Field>
                )}
              </>
            ) : (
              <>
                <Field label="Reason for visit">
                  <textarea
                    name="visitReason"
                    required
                    minLength={3}
                    maxLength={3000}
                    defaultValue={String(old?.visitReason ?? "")}
                  />
                </Field>
                {historyKeys.map((k) => {
                  const v = old?.[k] as { answer: string; text: string } | undefined;
                  return (
                    <section className="subcard padded stack" key={k} aria-label={historyLabels[k]}>
                      <h3>{historyLabels[k]}</h3>
                      <Field label={`${historyLabels[k]} response`}>
                        <select name={`${k}.answer`} required defaultValue={v?.answer ?? ""}>
                          <option value="">Choose your response</option>
                          <option value="UNKNOWN">I am unsure</option>
                          <option value="NONE">None reported</option>
                          <option value="REPORTED">I have information to report</option>
                        </select>
                      </Field>
                      <Field label={`${historyLabels[k]} details`}>
                        <textarea
                          name={`${k}.text`}
                          maxLength={5000}
                          defaultValue={v?.text ?? ""}
                        />
                      </Field>
                    </section>
                  );
                })}
              </>
            )}
          </IntakeForm>
        )}
      </details>
      <section className="card padded stack">
        <h2>Your submitted intake · {w.submissions.length}</h2>
        {!w.submissions.length && <p>No intake submitted yet.</p>}
        {w.submissions.map((s) => {
          const a = s.appointmentSnapshot as AppointmentEvidence | null;
          return (
            <details className="subcard padded" key={s.id}>
              <summary>
                {s.kind === "CONTACT" ? "Contact request" : "Health questionnaire"} ·{" "}
                {recordStamp(s.createdAt)} ·{" "}
                {s.status === "COMPLETE"
                  ? "Staff review complete"
                  : s.status === "SUPERSEDED"
                    ? "Replaced by a newer submission"
                    : "Awaiting staff review"}
              </summary>
              <p>
                {a
                  ? `Original visit: ${recordStamp(a.startsAt)} · ${a.provider} · ${a.location}`
                  : "General intake"}
              </p>
              {Object.keys(intakeFields)
                .filter((k) => Object.hasOwn(s.data as object, k))
                .map((k) => {
                  const v = (s.data as Record<string, unknown>)[k];
                  return (
                    <div key={k}>
                      <strong>{intakeFields[k as keyof typeof intakeFields]}</strong>
                      <p className="preserve">{reportText(v) || "Blank / removal proposed"}</p>
                      <p>{s.done.includes(k) ? "Staff reviewed" : "Pending staff review"}</p>
                    </div>
                  );
                })}
              {s.status !== "SUPERSEDED" && (
                <Link
                  className="button secondary"
                  href={`/portal/intake?kind=${s.kind}&correct=${s.id}`}
                >
                  Submit a correction
                </Link>
              )}
            </details>
          );
        })}
      </section>
    </div>
  );
}
