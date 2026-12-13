import Link from "next/link";
import { date, time } from "@/lib/format";
import { context, can } from "@/lib/auth";
import { conversationInbox } from "@/lib/clinical-messaging/service";
import { PageHeading, NoAccess, Badge } from "@/components/ui";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string>>;
}) {
  const ctx = await context();
  if (!can(ctx, "clinicalMessaging")) return <NoAccess />;
  const q = await searchParams,
    w = await conversationInbox(ctx, q),
    f = w.filters,
    page = Math.max(
      1,
      Math.min(
        Math.ceil(w.rows.length / 50) || 1,
        Number.isSafeInteger(Number(q.page)) ? Number(q.page) : 1,
      ),
    ),
    rows = w.rows.slice((page - 1) * 50, page * 50),
    url = (n: number) => `/clinical-messages?${new URLSearchParams({ ...f, page: String(n) })}`;
  return (
    <>
      <PageHeading
        title="Clinical messages"
        eyebrow="Care team inbox"
        description="Unanswered conversations, accountable ownership and follow-up dates. Portal publication is separate from reading or outside delivery."
        action={
          can(ctx, "settings") ? (
            <Link className="button secondary" href="/settings/clinical-messaging">
              Messaging settings
            </Link>
          ) : undefined
        }
      />
      <div className="notice">
        {w.counts.open} open · {w.counts.unanswered} awaiting practice reply · {w.counts.unassigned}{" "}
        need an active owner · {w.counts.overdue} past follow-up date. Dates use {w.timezone}.
      </div>
      <section className="card padded stack">
        <form action="/clinical-messages" className="form-grid">
          <label>
            Patient, MRN or subject
            <input name="q" defaultValue={f.q} maxLength={100} />
          </label>
          <label>
            Conversation status
            <select name="status" aria-label="Conversation status" defaultValue={f.status}>
              {["OPEN", "NEEDS_REVIEW", "WAITING_PATIENT", "RESOLVED", "ALL"].map((s) => (
                <option value={s} key={s}>
                  {s.replaceAll("_", " ")}
                </option>
              ))}
            </select>
          </label>
          <label>
            Clinical team
            <select name="team" aria-label="Clinical team" defaultValue={f.team}>
              <option value="ALL">All clinical teams</option>
              <option value="OPTOMETRISTS">Optometrists</option>
              <option value="TECHNICIANS">Technicians / clinical team</option>
            </select>
          </label>
          <label>
            Ownership / follow-up
            <select name="owner" aria-label="Ownership / follow-up" defaultValue={f.owner}>
              {["ALL", "MINE", "UNASSIGNED", "OVERDUE"].map((s) => (
                <option key={s} value={s}>
                  {s.replaceAll("_", " ")}
                </option>
              ))}
            </select>
          </label>
          <button className="button secondary">Find conversations</button>
        </form>
        <p>
          {w.rows.length} matching conversations · Page {page}
        </p>
        {rows.length === 0 ? (
          <p>No matching clinical conversations.</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Patient / subject</th>
                  <th>Status</th>
                  <th>Responsible staff</th>
                  <th>Follow-up</th>
                  <th>Latest patient message</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <Link href={`/patients/${r.patientId}/messages?conversation=${r.id}`}>
                        {r.firstName} {r.lastName} · {r.mrn}
                      </Link>
                      <p>{r.subject}</p>
                    </td>
                    <td>
                      <Badge status={r.status} />
                    </td>
                    <td>
                      {r.ownerName ?? "Unassigned"}
                      {r.needsOwner && <p className="notice">Needs active owner</p>}
                      <p>{r.team.toLowerCase()}</p>
                    </td>
                    <td>
                      {r.dueOn?.toISOString().slice(0, 10) ?? "No follow-up date"}
                      {r.overdue && <strong> · Overdue</strong>}
                    </td>
                    <td>
                      {r.lastPatientAt
                        ? `${date(r.lastPatientAt, w.timezone)} · ${time(r.lastPatientAt, w.timezone)}`
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <nav className="button-group" aria-label="Clinical inbox pages">
          {page > 1 && (
            <Link className="button secondary" href={url(page - 1)}>
              Previous
            </Link>
          )}
          {page * 50 < w.rows.length && (
            <Link className="button secondary" href={url(page + 1)}>
              Next
            </Link>
          )}
        </nav>
      </section>
    </>
  );
}
