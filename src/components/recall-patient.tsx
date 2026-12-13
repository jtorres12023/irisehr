"use client";
import Link from "next/link";
import { useState } from "react";
import type { recallWorkspace } from "@/lib/recalls/service";
import type { scheduleOptions } from "@/lib/scheduling/service";
import { shiftDay } from "@/lib/scheduling/calendar";
import type { Preferences } from "@/lib/recalls/contract";
import { recordStamp } from "@/lib/format";
import { RecallForm } from "./recall-form";
import { Badge } from "./ui";
type W = Awaited<ReturnType<typeof recallWorkspace>>;
type Options = Awaited<ReturnType<typeof scheduleOptions>>;
export function RecallPreferences({
  p,
  options,
  appointments,
}: {
  p: Preferences;
  options: Options;
  appointments: W["appointments"];
}) {
  return (
    <div className="form-grid">
      <label>
        Earliest date
        <input name="fromOn" type="date" required defaultValue={p.fromOn} />
      </label>
      <label>
        Latest date
        <input name="throughOn" type="date" required defaultValue={p.throughOn} />
      </label>
      <label>
        Earliest time
        <input name="start" type="time" required defaultValue={p.start} />
      </label>
      <label>
        Latest end time
        <input name="end" type="time" required defaultValue={p.end} />
      </label>
      <label>
        Visit length (minutes)
        <input
          name="duration"
          type="number"
          min={10}
          max={180}
          required
          defaultValue={p.duration}
        />
      </label>
      <label>
        Preferred provider
        <select name="providerId" aria-label="Preferred provider" defaultValue={p.providerId}>
          <option value="">Any active provider</option>
          {options.providers.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Preferred location
        <select name="locationId" aria-label="Preferred location" defaultValue={p.locationId}>
          <option value="">Any location</option>
          {options.locations.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Existing appointment to move
        <select
          name="targetAppointmentId"
          aria-label="Existing appointment to move"
          defaultValue={p.targetAppointmentId}
        >
          <option value="">New appointment</option>
          {appointments.map((a) => (
            <option key={a.id} value={a.id}>
              {recordStamp(a.startsAt)} · {a.status}
            </option>
          ))}
        </select>
      </label>
      <fieldset>
        <legend>Acceptable weekdays</legend>
        <div className="button-group">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((label, d) => (
            <label className="check" key={d}>
              <input
                name="weekdays"
                type="checkbox"
                value={d}
                defaultChecked={p.weekdays.includes(d)}
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
const preferences = (fd: FormData): Preferences => ({
  fromOn: String(fd.get("fromOn")),
  throughOn: String(fd.get("throughOn")),
  start: String(fd.get("start")),
  end: String(fd.get("end")),
  duration: Number(fd.get("duration")),
  providerId: String(fd.get("providerId")),
  locationId: String(fd.get("locationId")),
  targetAppointmentId: String(fd.get("targetAppointmentId")),
  weekdays: fd.getAll("weekdays").map(Number),
});
function Editor({
  w,
  options,
  kind,
  action,
}: {
  w: W;
  options: Options;
  kind: "RECALL" | "WAITLIST";
  action: "CREATE" | "UPDATE" | "REVIEW_SOURCE";
}) {
  const selected = action === "CREATE" ? null : w.selected,
    [sourceId, setSourceId] = useState(""),
    source = w.plans.find((p) => p.recordId === sourceId),
    fromOn = source?.payload.followUpOn ?? selected?.preferences.fromOn ?? w.today,
    p = selected?.preferences ?? {
      fromOn,
      throughOn: shiftDay(fromOn, 90),
      weekdays: [1, 2, 3, 4, 5],
      start: "09:00",
      end: "17:00",
      duration: 30,
      providerId: "",
      locationId: "",
      targetAppointmentId: "",
    },
    sourceAction = kind === "RECALL" && action !== "UPDATE";
  return (
    <RecallForm
      mode="ENTRY"
      reviewToken={`${selected?.basisFingerprint ?? "new"}:${source?.basisFingerprint ?? "manual"}`}
      target={action === "CREATE" ? `/patients/${w.patient.id}/recalls` : undefined}
      payload={(fd) => ({
        patientId: w.patient.id,
        recordId: selected?.row.recordId ?? "",
        version: selected?.row.version ?? 0,
        basisFingerprint: selected?.basisFingerprint ?? "0".repeat(64),
        action,
        kind,
        label: String(fd.get("label")),
        preferences: preferences(fd),
        carePlanId: sourceAction ? sourceId : "",
        sourceFingerprint: sourceAction ? (source?.basisFingerprint ?? "") : "",
        reason: String(fd.get("reason")),
      })}
      submit={
        action === "CREATE"
          ? kind === "RECALL"
            ? "Release recall to scheduling"
            : "Add to waitlist"
          : action === "REVIEW_SOURCE"
            ? "Approve current follow-up source"
            : "Save scheduling preferences"
      }
      confirmation={
        sourceAction
          ? "I reviewed this current care plan and approve the scheduling label, follow-up date and handoff."
          : "I reviewed patient availability, visit length and this scheduling request."
      }
    >
      {sourceAction && (
        <>
          <label>
            Clinical follow-up source
            <select
              required
              aria-label="Clinical follow-up source"
              value={sourceId}
              onChange={(e) => setSourceId(e.target.value)}
            >
              <option value="">Choose an active dated care plan</option>
              {w.plans.map((s) => (
                <option key={s.id} value={s.recordId}>
                  {s.payload.title} · {s.payload.followUpOn}
                </option>
              ))}
            </select>
          </label>
          {source && (
            <p className="notice preserve-whitespace">
              Clinical-only source: {source.payload.description}
              <br />
              Clinician follow-up date: {source.payload.followUpOn}. Clinical source details stay
              restricted; the approved label, date, preferences and handoff note are visible to
              scheduling staff.
            </p>
          )}
        </>
      )}
      <label>
        Scheduling label
        <input
          name="label"
          required
          minLength={3}
          maxLength={160}
          defaultValue={
            selected?.row.label ??
            (kind === "RECALL" ? "Follow-up appointment" : "Earlier appointment request")
          }
        />
      </label>
      <p>
        Use an operational label suitable for reception. Availability uses the clinic timezone.
        Choosing a time does not hold it.
      </p>
      <RecallPreferences
        key={source?.id ?? "preferences"}
        p={
          source
            ? { ...p, fromOn, throughOn: p.throughOn < fromOn ? shiftDay(fromOn, 90) : p.throughOn }
            : p
        }
        options={options}
        appointments={w.appointments}
      />
      <label>
        Review / change reason
        <textarea name="reason" required minLength={3} maxLength={2000} />
      </label>
      <p className="muted">
        This note is part of scheduling history and visible to scheduling staff. Keep private
        clinical details in the care plan.
      </p>
    </RecallForm>
  );
}
export function RecallPatient({
  w,
  options,
  canManage,
  canPublish,
}: {
  w: W;
  options: Options;
  canManage: boolean;
  canPublish: boolean;
}) {
  const s = w.selected,
    base = `/patients/${w.patient.id}/recalls`,
    statePayload = (action: string, fd: FormData) => ({
      patientId: w.patient.id,
      recordId: s!.row.recordId,
      version: s!.row.version,
      basisFingerprint: s!.basisFingerprint,
      kind: s!.row.kind,
      action,
      label: s!.row.label,
      preferences: s!.preferences,
      carePlanId: "",
      sourceFingerprint: "",
      reason: String(fd.get("reason")),
    });
  return (
    <div className="stack">
      <nav className="button-group">
        <Link className="button secondary" href="/recalls">
          Recall / waitlist worklist
        </Link>
        <Link className="button secondary" href={`/patients/${w.patient.id}`}>
          Back to chart
        </Link>
        {canManage && (
          <Link className="button secondary" href="/recalls/openings">
            Match an opening
          </Link>
        )}
      </nav>
      <p className="notice">
        A recall is a scheduling handoff, not a booked appointment or completed care. Manual contact
        outcomes do not confirm an appointment. Clinical source changes require clinician review.
      </p>
      <section className="card padded stack">
        <h2>Scheduling work</h2>
        {w.entries.length === 0 && <p>No recall or waitlist entries.</p>}
        {w.entries.map((e) => (
          <p key={e.row.recordId}>
            <Link href={`${base}?entry=${e.row.recordId}`}>{e.row.label}</Link> ·{" "}
            <Badge status={e.effective} /> · {e.row.kind.toLowerCase()}
            {e.row.dueOn ? ` · Due ${e.row.dueOn.toISOString().slice(0, 10)}` : ""}
          </p>
        ))}
      </section>
      {canManage && (
        <details className="card padded">
          <summary>Add a patient waitlist request</summary>
          <Editor w={w} options={options} kind="WAITLIST" action="CREATE" />
        </details>
      )}
      {canPublish && (
        <details className="card padded">
          <summary>Release a care-plan recall to scheduling</summary>
          {w.plans.length ? (
            <Editor w={w} options={options} kind="RECALL" action="CREATE" />
          ) : (
            <p>
              No active care plans with follow-up dates. Document the recommendation in Medications
              & care first.
            </p>
          )}
        </details>
      )}
      {s && (
        <section className="card padded stack">
          <h2>{s.row.label}</h2>
          <p>
            <Badge status={s.effective} /> · {s.preferences.fromOn}–{s.preferences.throughOn} ·{" "}
            {s.preferences.start}–{s.preferences.end} · {s.preferences.duration} minutes
          </p>
          {s.sourceStatus === "SOURCE_CHANGED" && (
            <p className="notice">
              Clinical follow-up source changed. Booking is blocked until a clinician reviews and
              releases the current source.
            </p>
          )}
          {s.appointment && (
            <Link className="button secondary" href={`/appointments/${s.appointment.id}`}>
              Review linked appointment
            </Link>
          )}
          {canManage && s.row.state === "ACTIVE" && (
            <>
              <details>
                <summary>Edit scheduling preferences</summary>
                <Editor
                  w={w}
                  options={options}
                  kind={s.row.kind as "RECALL" | "WAITLIST"}
                  action="UPDATE"
                />
              </details>
              <details>
                <summary>Record a manual contact attempt</summary>
                <RecallForm
                  mode="CONTACT"
                  reviewToken={s.basisFingerprint}
                  payload={(fd) => ({
                    patientId: w.patient.id,
                    recordId: s.row.recordId,
                    version: s.row.version,
                    basisFingerprint: s.basisFingerprint,
                    channel: String(fd.get("channel")),
                    outcome: String(fd.get("outcome")),
                    nextOn: String(fd.get("nextOn")),
                    reason: String(fd.get("reason")),
                  })}
                  submit="Record contact attempt"
                >
                  <label>
                    Contact method
                    <select name="channel" aria-label="Contact method">
                      <option value="PHONE">Phone</option>
                      <option value="IN_PERSON">In person</option>
                      <option value="OTHER">Other manual contact</option>
                    </select>
                  </label>
                  <label>
                    Contact outcome
                    <select name="outcome" aria-label="Contact outcome">
                      {[
                        "REACHED",
                        "NO_ANSWER",
                        "LEFT_MESSAGE",
                        "DECLINED",
                        "CALLBACK_REQUESTED",
                      ].map((o) => (
                        <option key={o} value={o}>
                          {o.replaceAll("_", " ")}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Next contact date
                    <input type="date" name="nextOn" />
                  </label>
                  <label>
                    Contact note
                    <textarea name="reason" required minLength={3} maxLength={2000} />
                  </label>
                </RecallForm>
              </details>
            </>
          )}
          {canPublish && s.row.kind === "RECALL" && (
            <details>
              <summary>Review / refresh clinical follow-up source</summary>
              <Editor w={w} options={options} kind="RECALL" action="REVIEW_SOURCE" />
            </details>
          )}
          {canManage && (
            <details>
              <summary>
                {s.row.state === "ACTIVE"
                  ? "Close this scheduling work"
                  : "Reopen this scheduling work"}
              </summary>
              <RecallForm
                mode="ENTRY"
                reviewToken={s.basisFingerprint}
                payload={(fd) => statePayload(s.row.state === "ACTIVE" ? "CLOSE" : "REOPEN", fd)}
                submit={s.row.state === "ACTIVE" ? "Close entry" : "Reopen entry"}
              >
                <p>
                  Original booking and clinical plan evidence remain intact. Reopening does not
                  cancel a linked appointment.
                </p>
                <label>
                  Disposition reason
                  <textarea name="reason" required minLength={3} maxLength={2000} />
                </label>
              </RecallForm>
            </details>
          )}
          <details>
            <summary>Contact history ({s.contacts.length})</summary>
            {s.contacts.map((c) => (
              <article className="message-entry" key={c.id}>
                <strong>
                  {c.outcome.replaceAll("_", " ")} · {c.channel}
                </strong>
                <p>
                  {c.actorName} · {recordStamp(c.createdAt)} · Next{" "}
                  {c.nextOn?.toISOString().slice(0, 10) ?? "Not set"}
                </p>
                <p className="preserve-whitespace">{c.note}</p>
              </article>
            ))}
          </details>
          <details>
            <summary>Original scheduling revisions ({w.history.length})</summary>
            {w.history.map((r) => (
              <article className="message-entry" key={r.id}>
                <strong>
                  {r.action} · Version {r.version} · {r.state}
                </strong>
                <p>
                  {r.actorName} · {recordStamp(r.createdAt)}
                </p>
                <p className="preserve-whitespace">{r.reason}</p>
                <p>
                  {r.patientConfirmed ? "Patient acceptance of booking explicitly recorded" : ""}
                </p>
              </article>
            ))}
          </details>
        </section>
      )}
    </div>
  );
}
