"use client";
import Link from "next/link";
import { date, time } from "@/lib/format";
import type { patientConversations } from "@/lib/clinical-messaging/service";
import { topics } from "@/lib/clinical-messaging/contract";
import { ClinicalMessageForm } from "./clinical-message-form";
import { Badge } from "./ui";
export function ClinicalMessagePatient({
  w,
}: {
  w: Awaited<ReturnType<typeof patientConversations>>;
}) {
  const { policy, selected } = w;
  return (
    <div className="stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">Patient portal</div>
          <h1>Clinical messages</h1>
          <p>Questions and replies shared with your clinical care team.</p>
        </div>
        <Link className="button secondary" href="/portal">
          Back to portal
        </Link>
      </div>
      {policy ? (
        <section className="notice" aria-label="Messaging guidance">
          <h2>Before you send</h2>
          <p className="preserve-whitespace">{policy.urgentGuidance}</p>
          <p className="preserve-whitespace">{policy.responseExpectation}</p>
          <p>Recorded in the portal does not mean a clinician has reviewed it.</p>
          {!policy.enabled && (
            <strong>New messages are paused. Contact the practice directly.</strong>
          )}
        </section>
      ) : (
        <p className="notice">
          Clinical messaging has not been enabled by your practice. Contact the practice directly.
        </p>
      )}
      <section className="card padded stack">
        <div className="card-title-row">
          <h2>Your conversations</h2>
          {policy?.enabled && (
            <Link href="/portal/messages" className="button secondary">
              Start a new conversation
            </Link>
          )}
        </div>
        {w.threads.length === 0 && <p>No conversations yet.</p>}
        {w.threads.length > 0 && (
          <details>
            <summary>Browse conversation history ({w.threads.length})</summary>
            {w.threads.map((t) => (
              <article key={t.id}>
                <Link
                  href={`/portal/messages?conversation=${t.id}`}
                  aria-current={t.id === selected?.id ? "page" : undefined}
                >
                  {t.subject}
                </Link>
                <p>
                  <Badge status={t.status} /> · Updated {date(t.updatedAt, w.timezone)} ·{" "}
                  {time(t.updatedAt, w.timezone)}
                </p>
              </article>
            ))}
          </details>
        )}
      </section>
      <section className="card padded stack">
        <h2>{selected ? selected.subject : "New clinical conversation"}</h2>
        {selected && (
          <>
            <p>
              <Badge status={selected.status} />
            </p>
            <p>
              {selected.status === "NEEDS_REVIEW"
                ? "Your latest message is awaiting practice review."
                : selected.status === "WAITING_PATIENT"
                  ? "Your care team has replied. Read their response below."
                  : "The practice marked this conversation resolved. Sending another message will reopen it for review."}
            </p>
            {w.messages.map((m) => (
              <article className="message-entry" key={m.id}>
                <strong>{m.sender === "PATIENT" ? "You" : m.actorName}</strong>
                <p className="muted">
                  {date(m.createdAt, w.timezone)} · {time(m.createdAt, w.timezone)}
                </p>
                <p className="preserve-whitespace">{m.body}</p>
                {m.policySnapshot && (
                  <details>
                    <summary>Guidance acknowledged when sent</summary>
                    <p>{m.policySnapshot.responseExpectation}</p>
                    <p>{m.policySnapshot.urgentGuidance}</p>
                  </details>
                )}
              </article>
            ))}
          </>
        )}
        {policy ? (
          <ClinicalMessageForm
            key={selected?.id ?? "new"}
            reviewToken={`${selected?.publicVersion ?? 0}:${policy.id}`}
            unavailable={!policy.enabled}
            mode="PATIENT"
            newConversation={!selected}
            payload={(fd) => ({
              conversationId: selected?.id ?? "",
              publicVersion: selected?.publicVersion ?? 0,
              subject: selected?.subject ?? String(fd.get("subject")),
              topic: selected?.topic ?? String(fd.get("topic")),
              body: String(fd.get("body")),
              policyId: policy.id,
              policyFingerprint: w.policyFingerprint,
            })}
            confirmation="I am the adult patient, have read the current response and urgent-use guidance, and understand this message is for non-urgent communication."
            submit={
              selected?.status === "RESOLVED"
                ? "Send and reopen conversation"
                : "Send clinical message"
            }
          >
            {!selected && (
              <>
                <label>
                  Subject
                  <input name="subject" required minLength={3} maxLength={160} />
                </label>
                <label>
                  Reason for message
                  <select name="topic" aria-label="Reason for message">
                    {topics.map((t) => (
                      <option key={t} value={t}>
                        {t.replaceAll("_", " ")}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <label>
              Your message
              <textarea name="body" required minLength={3} maxLength={10000} rows={6} />
            </label>
          </ClinicalMessageForm>
        ) : (
          <p>Contact the practice directly while new portal messages are unavailable.</p>
        )}
      </section>
    </div>
  );
}
