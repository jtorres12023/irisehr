"use client";
import type { PolicySnapshot } from "@/lib/clinical-messaging/contract";
import Link from "next/link";
import { date, time } from "@/lib/format";
import type { conversationWorkspace } from "@/lib/clinical-messaging/service";
import { ClinicalMessageForm } from "./clinical-message-form";
import { Badge } from "./ui";
export function ClinicalMessageStaff({
  w,
  canReply,
}: {
  w: Awaited<ReturnType<typeof conversationWorkspace>>;
  canReply: boolean;
}) {
  const s = w.selected,
    base = `/patients/${w.patient.id}/messages`;
  function editor(kind: "REPLY" | "NOTE" | "ROUTE" | "RESOLVE" | "REOPEN") {
    if (!s) return null;
    const title = {
      REPLY: "Patient-visible reply",
      NOTE: "Private staff note",
      ROUTE: "Ownership / follow-up change reason",
      RESOLVE: "Private resolution reason",
      REOPEN: "Private reopening reason",
    }[kind];
    return (
      <ClinicalMessageForm
        key={`${s.thread.id}:${kind}`}
        reviewToken={s.basisFingerprint}
        mode="STAFF"
        previewReply={kind === "REPLY"}
        payload={(fd) => ({
          patientId: w.patient.id,
          conversationId: s.thread.id,
          version: s.latest.version,
          basisFingerprint: s.basisFingerprint,
          kind,
          body: String(fd.get("body")),
          ownerId: kind === "ROUTE" ? String(fd.get("ownerId") ?? "") : "",
          team: kind === "ROUTE" ? String(fd.get("team")) : "OPTOMETRISTS",
          dueOn: kind === "ROUTE" ? String(fd.get("dueOn") ?? "") : "",
        })}
        submit={
          {
            REPLY: "Publish clinical reply",
            NOTE: "Save private note",
            ROUTE: "Save ownership and follow-up",
            RESOLVE: "Resolve conversation",
            REOPEN: "Reopen conversation",
          }[kind]
        }
        confirmation={
          kind === "REPLY"
            ? "I reviewed the conversation and approve this exact reply for patient visibility."
            : "I reviewed the current conversation and this private workflow change."
        }
      >
        {kind === "ROUTE" && (
          <div className="form-grid">
            <label>
              Clinical team
              <select name="team" aria-label="Clinical team" defaultValue={s.latest.team}>
                <option value="OPTOMETRISTS">Optometrists</option>
                <option value="TECHNICIANS">Technicians / clinical team</option>
              </select>
            </label>
            <label>
              Responsible staff member
              <select
                name="ownerId"
                aria-label="Responsible staff member"
                defaultValue={s.latest.ownerId ?? ""}
              >
                <option value="">Unassigned</option>
                {!w.staff.some((u) => u.userId === s.latest.ownerId) && s.latest.ownerId && (
                  <option value={s.latest.ownerId}>Previous owner unavailable — reassign</option>
                )}
                {w.staff.map((u) => (
                  <option key={u.userId} value={u.userId}>
                    {u.user.name} · {u.roles.join(", ")}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Follow-up due date (clinic date)
              <input
                name="dueOn"
                type="date"
                defaultValue={s.latest.dueOn?.toISOString().slice(0, 10) ?? ""}
              />
            </label>
          </div>
        )}
        <label>
          {title}
          <textarea
            name="body"
            required
            minLength={3}
            maxLength={10000}
            rows={kind === "REPLY" ? 5 : 3}
          />
        </label>
      </ClinicalMessageForm>
    );
  }
  return (
    <div className="stack">
      <nav className="button-group">
        <Link className="button secondary" href="/clinical-messages">
          Clinical inbox
        </Link>
        <Link className="button secondary" href={`/patients/${w.patient.id}`}>
          Back to chart
        </Link>
      </nav>
      <section className="card padded stack">
        <h2>Patient conversations</h2>
        {w.threads.length === 0 && <p>No clinical conversations for this patient.</p>}
        {w.threads.length > 0 && (
          <details open={!s}>
            <summary>Browse patient conversations ({w.threads.length})</summary>
            {w.threads.map((t) => (
              <article key={t.id}>
                <Link
                  href={`${base}?conversation=${t.id}`}
                  aria-current={t.id === s?.thread.id ? "page" : undefined}
                >
                  {t.subject}
                </Link>
                <p>
                  <Badge status={t.latest.status} /> · {t.topic.replaceAll("_", " ")}
                </p>
              </article>
            ))}
          </details>
        )}
      </section>
      {s && (
        <>
          <section className="card padded stack">
            <h2>{s.thread.subject}</h2>
            <p>
              <Badge status={s.latest.status} /> · {s.latest.team.toLowerCase()} · Owner:{" "}
              {w.staff.find((u) => u.userId === s.latest.ownerId)?.user.name ??
                (s.latest.ownerId ? "Unavailable — reassign" : "Unassigned")}{" "}
              · Due: {s.latest.dueOn?.toISOString().slice(0, 10) ?? "Not set"}
            </p>
            <p className="notice">
              Patient-visible replies are published explicitly. Private notes, routing and
              resolution reasons remain staff-only. Messages do not update chart findings, publish
              documents or record patient contact outside the portal.
            </p>
            {s.events.map((e) => (
              <article
                key={e.id}
                className={`message-entry ${["NOTE", "ROUTE", "RESOLVE", "REOPEN"].includes(e.kind) ? "private-entry" : ""}`}
              >
                <strong>
                  {e.kind === "OPEN" || e.kind === "MESSAGE"
                    ? "Patient message"
                    : e.kind === "REPLY"
                      ? "Published clinical reply"
                      : `Private ${e.kind.toLowerCase()} evidence`}
                </strong>
                <p className="muted">
                  {e.actorName} · {date(e.createdAt, w.timezone)} · {time(e.createdAt, w.timezone)}{" "}
                  · Version {e.version}
                </p>
                <p className="preserve-whitespace">{e.body}</p>
                {e.policySnapshot && (
                  <details>
                    <summary>Patient guidance acknowledged at send time</summary>
                    <p>{(e.policySnapshot as unknown as PolicySnapshot).responseExpectation}</p>
                    <p>{(e.policySnapshot as unknown as PolicySnapshot).urgentGuidance}</p>
                  </details>
                )}
                {e.kind === "ROUTE" && (
                  <p>
                    {e.team} · Owner:{" "}
                    {w.staff.find((u) => u.userId === e.ownerId)?.user.name ??
                      (e.ownerId ? "Previous staff member (not active)" : "Unassigned")}{" "}
                    · Due {e.dueOn?.toISOString().slice(0, 10) ?? "Not set"}
                  </p>
                )}
              </article>
            ))}
          </section>
          {s.latest.status !== "RESOLVED" && canReply && (
            <section className="card padded stack">
              <h2>Reply to the patient</h2>
              {editor("REPLY")}
            </section>
          )}
          <section className="card padded stack">
            <h2>Private clinical coordination</h2>
            <details>
              <summary>Add a private staff note</summary>
              {editor("NOTE")}
            </details>
            {s.latest.status !== "RESOLVED" && (
              <details>
                <summary>Assign / route / set follow-up date</summary>
                {editor("ROUTE")}
              </details>
            )}
            {s.latest.status === "RESOLVED" ? (
              <details>
                <summary>Reopen for clinical review</summary>
                {editor("REOPEN")}
              </details>
            ) : (
              canReply && (
                <details>
                  <summary>Resolve after replying</summary>
                  <p>
                    The latest patient message must have a published reply. Resolution does not
                    assert that the patient read it.
                  </p>
                  {editor("RESOLVE")}
                </details>
              )
            )}
          </section>
        </>
      )}
    </div>
  );
}
