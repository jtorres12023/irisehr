import Link from "next/link";
import { context } from "@/lib/auth";
import { intakeInbox } from "@/lib/intake/service";
import { PageHeading } from "@/components/ui";
import { Field } from "@/components/forms";
import { recordStamp } from "@/lib/format";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string>>;
}) {
  const ctx = await context(),
    w = await intakeInbox(ctx, await searchParams),
    f = w.filters,
    url = (page: number) => `/intake?${new URLSearchParams({ ...f, page: String(page) })}`;
  return (
    <>
      <PageHeading
        action={
          w.canHistory ? (
            <Link className="button secondary" href="/clinical-consents">
              Clinical consent review
            </Link>
          ) : undefined
        }
        eyebrow="Staff review"
        title="Patient intake"
        description="Original patient responses remain separate from reconciled chart values."
      />
      <section className="card padded stack">
        <form className="form-grid" action="/intake" data-workspace-navigation>
          <Field label="Patient name or MRN">
            <input name="q" defaultValue={f.q} maxLength={100} />
          </Field>
          {w.canHistory && (
            <Field label="Intake type">
              <select name="kind" defaultValue={f.kind}>
                <option value="ALL">All authorized intake</option>
                <option value="CONTACT">Contact requests</option>
                <option value="HISTORY">Health questionnaires</option>
              </select>
            </Field>
          )}
          <Field label="Intake review status">
            <select name="status" defaultValue={f.status}>
              <option value="PENDING">Pending staff review</option>
              <option value="COMPLETE">Complete</option>
              <option value="SUPERSEDED">Superseded</option>
              <option value="ALL">All history</option>
            </select>
          </Field>
          <button className="button secondary" type="submit">
            Find intake
          </button>
        </form>
        <h2>{w.total} matching submissions</h2>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Patient</th>
                <th>Intake</th>
                <th>Status</th>
                <th>Submitted</th>
              </tr>
            </thead>
            <tbody>
              {w.rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <Link href={`/patients/${r.patient.id}/intake?submission=${r.id}`}>
                      {r.patient.firstName} {r.patient.lastName}
                    </Link>
                    <p>{r.patient.mrn}</p>
                  </td>
                  <td>{r.kind === "CONTACT" ? "Contact request" : "Health questionnaire"}</td>
                  <td>
                    {r.status.toLowerCase()} · {r.pending.length} fields pending
                  </td>
                  <td>{recordStamp(r.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!w.rows.length && <p>No intake matches this view.</p>}
        <nav className="button-group" aria-label="Intake pages">
          <span>
            Page {f.page} · {w.total} submissions
          </span>
          {f.page > 1 && <Link href={url(f.page - 1)}>Previous intake</Link>}
          {f.page * 25 < w.total && <Link href={url(f.page + 1)}>Next intake</Link>}
        </nav>
      </section>
    </>
  );
}
