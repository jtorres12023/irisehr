import Link from "next/link";
import { context, can } from "@/lib/auth";
import { recallInbox } from "@/lib/recalls/service";
import { findSchedulingPatients } from "@/lib/scheduling/service";
import { PageHeading, NoAccess, Badge } from "@/components/ui";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string>>;
}) {
  const ctx = await context();
  if (!can(ctx, "readSchedule")) return <NoAccess />;
  const q = await searchParams,
    w = await recallInbox(ctx, q),
    f = w.filters,
    page = Math.max(
      1,
      Math.min(
        Math.ceil(w.rows.length / 50) || 1,
        Number.isSafeInteger(Number(q.page)) ? Number(q.page) : 1,
      ),
    ),
    results =
      typeof q.patientSearch === "string" &&
      q.patientSearch.trim().length >= 2 &&
      can(ctx, "schedule")
        ? await findSchedulingPatients(ctx, q.patientSearch)
        : null,
    url = (p: number) => `/recalls?${new URLSearchParams({ ...f, page: String(p) })}`;
  return (
    <>
      <PageHeading
        title="Recalls & waitlist"
        eyebrow="Scheduling follow-through"
        description="Approved follow-up work, patient preferences and recorded contact. An opening suggestion is not a reservation."
        action={
          <div className="button-group">
            <Link className="button secondary" href="/schedule">
              Schedule
            </Link>
            {can(ctx, "schedule") && (
              <Link className="button primary" href="/recalls/openings">
                Match an opening
              </Link>
            )}
          </div>
        }
      />
      <p className="notice">
        {w.counts.open} open · {w.counts.overdue} recalls overdue · {w.counts.callbackDue} contact
        follow-ups due · {w.counts.attention} need review
      </p>
      {can(ctx, "schedule") && (
        <details className="card padded">
          <summary>Find a patient to add a request</summary>
          <form action="/recalls" className="form-grid">
            <label>
              Patient name, MRN, DOB or phone
              <input
                name="patientSearch"
                minLength={2}
                maxLength={100}
                required
                defaultValue={q.patientSearch}
              />
            </label>
            <button className="button secondary">Find patient</button>
          </form>
          {results?.patients.map((p) => (
            <p key={p.id}>
              <Link href={`/patients/${p.id}/recalls`}>
                {p.firstName} {p.lastName} · {p.mrn} · DOB {p.dateOfBirth}
              </Link>
            </p>
          ))}
          {results?.more && <p>More patients match. Refine the search.</p>}
          {results && results.patients.length === 0 && (
            <p>
              No matching patients.{" "}
              <Link href="/schedule">Open Schedule to register a new patient</Link>, then add the
              request to their record.
            </p>
          )}
        </details>
      )}
      <section className="card padded stack">
        <form action="/recalls" className="form-grid">
          <label>
            Patient, MRN or scheduling label
            <input name="q" maxLength={100} defaultValue={f.q} />
          </label>
          <label>
            Entry type
            <select name="kind" aria-label="Entry type" defaultValue={f.kind}>
              {["ALL", "RECALL", "WAITLIST"].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label>
            Work status
            <select name="status" aria-label="Work status" defaultValue={f.status}>
              {["OPEN", "ACTIVE", "BOOKED", "CLOSED", "ATTENTION", "ALL"].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <button className="button secondary">Find scheduling work</button>
        </form>
        <p>
          {w.rows.length} matching entries · Page {page}
        </p>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Patient / scheduling work</th>
                <th>State</th>
                <th>Due / availability</th>
                <th>Last contact</th>
              </tr>
            </thead>
            <tbody>
              {w.rows.slice((page - 1) * 50, page * 50).map((e) => (
                <tr key={e.row.recordId}>
                  <td>
                    <Link href={`/patients/${e.row.patientId}/recalls?entry=${e.row.recordId}`}>
                      {e.patient.firstName} {e.patient.lastName} · {e.patient.mrn}
                    </Link>
                    <p>
                      {e.row.label} · {e.row.kind}
                    </p>
                  </td>
                  <td>
                    <Badge status={e.effective} />
                    {e.overdue && <p>Recall overdue</p>}
                    {e.callbackDue && <p>Contact follow-up due</p>}
                  </td>
                  <td>
                    {e.row.dueOn?.toISOString().slice(0, 10) ?? "Waitlist"}
                    <p>
                      {e.preferences.fromOn}–{e.preferences.throughOn} · {e.preferences.duration}{" "}
                      min
                    </p>
                  </td>
                  <td>
                    {e.contacts.at(-1)?.outcome.replaceAll("_", " ") ?? "No recorded contact"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {w.rows.length === 0 && <p>No matching scheduling work.</p>}
        <nav className="button-group" aria-label="Recall worklist pages">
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
