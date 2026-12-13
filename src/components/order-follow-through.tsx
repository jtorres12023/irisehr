"use client";
import Link from "next/link";
import { useState } from "react";
import type { orderFollowSource } from "@/lib/orders/follow-service";
import { followLabels, type FollowData } from "@/lib/orders/follow-contract";
import { recordStamp } from "@/lib/format";
import { ClinicalOrderForm } from "./clinical-order-form";
import { Field } from "./forms";
type F = Awaited<ReturnType<typeof orderFollowSource>>;
export function OrderFollowThrough({
  f,
  patientId,
  orderId,
  orderVersion,
  canReview,
  today,
}: {
  f: F;
  patientId: string;
  orderId: string;
  orderVersion: number;
  canReview: boolean;
  today: string;
}) {
  const [taskMode, setTaskMode] = useState(f.task ? "KEEP" : "NONE"),
    [outcome, setOutcome] = useState("NO_ANSWER");
  const base = {
      patientId,
      orderId,
      orderVersion,
      followVersion: f.version,
      basisFingerprint: f.basisFingerprint,
    },
    value = (fd: FormData, key: string) => String(fd.get(key) ?? ""),
    editable = f.stage !== "CANCELLED";
  const owners = (name = "ownerId") => (
    <Field label="Follow-through owner">
      <select name={name} defaultValue={f.owner?.id ?? ""}>
        <option value="">Unassigned</option>
        {f.owners.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </Field>
  );
  const review = f.review?.data as FollowData | undefined;
  return (
    <section className="stack order-follow-through" aria-label="Review and patient follow-through">
      <h3>Review & patient follow-through</h3>
      <p>
        <strong>{followLabels[f.stage]}</strong> · {f.owner?.name ?? "Unassigned"} · Due{" "}
        {f.dueOn || "not set"}
        {f.overdue && <strong> · Overdue</strong>}
      </p>
      {f.review ? (
        <div className="subcard padded">
          <strong>Current acknowledgment · {f.review.actorName}</strong>
          <p>
            {recordStamp(f.review.createdAt)} ·{" "}
            {review?.resultsComplete ? "All expected results included" : "More results expected"}
          </p>
          <p className="preserve">{review?.note}</p>
          <p>
            Patient contact: {review?.notification === "REQUIRED" ? "required" : "not required"}
            {review?.notificationReason && ` · ${review.notificationReason}`}
          </p>
        </div>
      ) : (
        <p className="notice">
          {f.lastReview
            ? "Earlier acknowledgment is historical. Current result evidence needs another clinician review."
            : "No current clinician acknowledgment. Receiving a result does not complete review."}
        </p>
      )}
      {f.task && (
        <p>
          <Link href={`/work/${f.task.id}`}>Clinical follow-up task: {f.task.title}</Link> ·{" "}
          {f.task.status.toLowerCase()} · version {f.task.version}. Task changes remain separate
          from patient communication.
        </p>
      )}
      {f.contact && (
        <p>
          Latest current-review contact:{" "}
          {(f.contact.data as FollowData).outcome?.replaceAll("_", " ").toLowerCase()} ·{" "}
          {recordStamp((f.contact.data as FollowData).occurredAt!)} · {f.contact.actorName}
        </p>
      )}
      {f.exception && (
        <p className="notice">
          Clinician exception:{" "}
          {(f.exception.data as FollowData).code?.replaceAll("_", " ").toLowerCase()} ·{" "}
          {(f.exception.data as FollowData).note}. New result evidence or explicit reopening
          requires another review.
        </p>
      )}
      {editable && (
        <details className="subcard padded">
          <summary>Assign owner and follow-through date</summary>
          <ClinicalOrderForm
            kind="FOLLOW_ASSIGN"
            submit="Save follow-through ownership"
            payload={(fd) => ({
              ...base,
              ownerId: value(fd, "ownerId"),
              dueOn: value(fd, "dueOn"),
              note: value(fd, "note"),
            })}
          >
            <div className="form-grid">
              {owners()}
              <Field label="Follow-through due date">
                <input name="dueOn" type="date" defaultValue={f.dueOn} />
              </Field>
            </div>
            <Field label="Ownership note">
              <textarea name="note" required minLength={3} maxLength={2000} />
            </Field>
          </ClinicalOrderForm>
        </details>
      )}
      {editable && f.stage !== "EXCEPTION" && canReview && f.evidence.resultIds.length > 0 && (
        <details className="subcard padded">
          <summary>Acknowledge current results</summary>
          <p>
            Review every current result above and its linked document. This acknowledges the exact
            current receipts; later additions, corrections or document changes require another
            acknowledgment.
          </p>
          <ClinicalOrderForm
            kind="FOLLOW_REVIEW"
            submit="Record clinician acknowledgment"
            payload={(fd) => ({
              ...base,
              note: value(fd, "note"),
              resultsComplete: fd.get("resultsComplete") === "on",
              notification: value(fd, "notification"),
              notificationReason: value(fd, "notificationReason"),
              ownerId: value(fd, "ownerId"),
              dueOn: value(fd, "dueOn"),
              taskMode,
              taskId: taskMode === "KEEP" ? (f.task?.id ?? "") : "",
              taskVersion: taskMode === "KEEP" ? (f.task?.version ?? 0) : 0,
              taskTitle: value(fd, "taskTitle"),
              taskNote: value(fd, "taskNote"),
              taskDueOn: value(fd, "taskDueOn"),
            })}
          >
            <Field label="Clinician interpretation and follow-through plan">
              <textarea name="note" required minLength={3} maxLength={6000} />
            </Field>
            <label className="check">
              <input name="resultsComplete" type="checkbox" />
              All expected results for this order are included in this review.
            </label>
            <div className="form-grid">
              <Field label="Patient communication decision">
                <select name="notification">
                  <option value="REQUIRED">Communication required</option>
                  <option value="NOT_REQUIRED">Not required — explain why</option>
                </select>
              </Field>
              {owners()}
              <Field label="Review follow-through due date">
                <input name="dueOn" type="date" defaultValue={f.dueOn || today} />
              </Field>
            </div>
            <Field label="Why communication is not required">
              <textarea name="notificationReason" maxLength={1000} />
            </Field>
            <Field label="Clinical follow-up task">
              <select value={taskMode} onChange={(e) => setTaskMode(e.target.value)}>
                {f.task ? (
                  <option value="KEEP">Keep linked task and reviewed status</option>
                ) : (
                  <>
                    <option value="NONE">No task created</option>
                    <option value="CREATE">Create a clinical task with this review</option>
                  </>
                )}
              </select>
            </Field>
            {taskMode === "CREATE" && (
              <>
                <Field label="Clinical task title">
                  <input name="taskTitle" required minLength={3} maxLength={160} />
                </Field>
                <Field label="Clinical task due date">
                  <input type="date" name="taskDueOn" required />
                </Field>
                <Field label="Clinical task instructions">
                  <textarea name="taskNote" maxLength={4000} />
                </Field>
                <p>
                  The task is assigned to the selected owner. Task completion remains independent of
                  communication.
                </p>
              </>
            )}
          </ClinicalOrderForm>
        </details>
      )}
      {editable &&
        f.stage !== "EXCEPTION" &&
        f.stage !== "COMPLETE" &&
        (f.contact?.data as FollowData | undefined)?.outcome !== "REACHED" &&
        f.review &&
        f.decision.resultsComplete &&
        f.decision.notification === "REQUIRED" && (
          <details className="subcard padded">
            <summary>Record patient communication or attempt</summary>
            <p>
              Document an action that already occurred. This form sends no message. No answer,
              voicemail or refusal remains outstanding.
            </p>
            <ClinicalOrderForm
              kind="FOLLOW_CONTACT"
              submit="Record actual contact evidence"
              payload={(fd) => ({
                ...base,
                reviewId: f.review!.id,
                channel: value(fd, "channel"),
                outcome,
                occurredAt: new Date(value(fd, "occurredAt") + "Z").toISOString(),
                recipient: value(fd, "recipient"),
                summary: value(fd, "summary"),
                communicated: fd.get("communicated") === "on",
                nextDueOn: value(fd, "nextDueOn"),
              })}
            >
              <div className="form-grid">
                <Field label="Contact method">
                  <select name="channel">
                    <option value="PHONE">Phone</option>
                    <option value="IN_PERSON">In person</option>
                    <option value="LETTER">Letter — actual delivery evidence</option>
                    <option value="OTHER">Other manual method</option>
                  </select>
                </Field>
                <Field label="Actual contact outcome">
                  <select value={outcome} onChange={(e) => setOutcome(e.target.value)}>
                    <option value="NO_ANSWER">No answer</option>
                    <option value="LEFT_MESSAGE">Message left — no communication confirmed</option>
                    <option value="REACHED">Reviewed results communicated</option>
                    <option value="DECLINED">Patient declined</option>
                    <option value="NO_CONTACT_INFO">No usable contact information</option>
                  </select>
                </Field>
                <Field label="Contact time (UTC)">
                  <input
                    name="occurredAt"
                    required
                    type="datetime-local"
                    defaultValue={new Date().toISOString().slice(0, 16)}
                  />
                </Field>
                <Field label="Recipient / representative">
                  <input
                    name="recipient"
                    required={outcome === "REACHED"}
                    minLength={outcome === "REACHED" ? 3 : undefined}
                    maxLength={300}
                  />
                </Field>
              </div>
              <Field label="Contact summary">
                <textarea name="summary" required minLength={3} maxLength={4000} />
              </Field>
              {outcome === "REACHED" ? (
                <label className="check">
                  <input type="checkbox" name="communicated" required />I confirmed that the
                  reviewed results were communicated to this recipient.
                </label>
              ) : (
                <Field label="Next contact due date">
                  <input name="nextDueOn" type="date" required defaultValue={f.dueOn || today} />
                </Field>
              )}
            </ClinicalOrderForm>
          </details>
        )}
      {editable && canReview && (
        <details className="subcard padded">
          <summary>Corrections and exceptions</summary>
          <details className="subcard padded">
            <summary>Reopen follow-through for another review</summary>
            <ClinicalOrderForm
              kind="FOLLOW_REOPEN"
              submit="Reopen and require clinician review"
              payload={(fd) => ({ ...base, note: value(fd, "note") })}
            >
              <Field label="Reopening explanation">
                <textarea name="note" required minLength={3} maxLength={2000} />
              </Field>
            </ClinicalOrderForm>
          </details>
          {f.stage !== "EXCEPTION" && (
            <details className="subcard padded">
              <summary>Close with a clinician exception</summary>
              <p>
                Preserve missing results or unresolved communication with an attributed explanation.
                This does not mark a result reviewed, notify anyone or close a separate task.
              </p>
              <ClinicalOrderForm
                kind="FOLLOW_EXCEPTION"
                submit="Record clinician exception"
                payload={(fd) => ({ ...base, code: value(fd, "code"), note: value(fd, "note") })}
              >
                <Field label="Exception type">
                  <select name="code">
                    <option value="MISSING_RESULTS">Results could not be obtained</option>
                    <option value="UNREACHABLE">Unable to reach patient</option>
                    <option value="DECLINED">Patient declined</option>
                    <option value="OTHER">Other explained exception</option>
                  </select>
                </Field>
                <Field label="Exception explanation">
                  <textarea name="note" required minLength={3} maxLength={4000} />
                </Field>
              </ClinicalOrderForm>
            </details>
          )}
        </details>
      )}
      <details className="subcard padded">
        <summary>Review and communication history · {f.events.length}</summary>
        {f.events.map((e) => {
          const d = e.data as FollowData;
          return (
            <article className="subcard padded stack" key={e.id}>
              <strong>
                {e.kind.replaceAll("_", " ").toLowerCase()} · version {e.version} · {e.actorName}
              </strong>
              <p>
                {recordStamp(e.createdAt)} · Order version {e.orderVersion}
              </p>
              <p className="preserve">{d.note || d.summary || e.reason}</p>
              {d.outcome && (
                <p>
                  {d.outcome.replaceAll("_", " ").toLowerCase()} · {d.channel} ·{" "}
                  {d.recipient || "No recipient confirmed"} ·{" "}
                  {d.occurredAt && recordStamp(d.occurredAt)}
                </p>
              )}
              <p className="preserve">Reason: {e.reason}</p>
              {f.voidedContacts.includes(e.id) && (
                <strong>Entered in error — original retained</strong>
              )}
              {editable &&
                canReview &&
                e.kind === "CONTACT" &&
                !f.voidedContacts.includes(e.id) && (
                  <details>
                    <summary>Mark contact evidence entered in error</summary>
                    <ClinicalOrderForm
                      kind="FOLLOW_VOID_CONTACT"
                      submit="Retain contact and mark entered in error"
                      payload={(fd) => ({ ...base, contactId: e.id, note: value(fd, "note") })}
                    >
                      <Field label="Contact correction explanation">
                        <textarea name="note" required minLength={3} maxLength={2000} />
                      </Field>
                    </ClinicalOrderForm>
                  </details>
                )}
            </article>
          );
        })}
      </details>
    </section>
  );
}
