import Link from "next/link";
import { context, can } from "@/lib/auth";
import { releaseQueue } from "@/lib/prescriptions/release";
import { PageHeading, NoAccess, Badge, Empty } from "@/components/ui";
import { birthDate, date } from "@/lib/format";
export default async function Releases({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const ctx = await context();
  if (!can(ctx, "patients")) return <NoAccess />;
  const query = await searchParams;
  let w;
  try {
    w = await releaseQueue(ctx, {
      q: query.q ?? "",
      kind: query.kind ?? "ALL",
      state: query.state ?? "PENDING",
      page: query.page ?? 1,
    });
  } catch (e) {
    if (e instanceof Error && e.name === "ZodError")
      return (
        <p className="notice">
          Invalid release filters. <Link href="/prescriptions/releases">Reset filters</Link>
        </p>
      );
    throw e;
  }
  const href = (page: number) =>
    "/prescriptions/releases?" +
    new URLSearchParams({ ...w.filters, page: String(page) }).toString();
  return (
    <div className="stack">
      <PageHeading
        eyebrow="PRESCRIPTION RELEASES"
        title="Paper prescription follow-through"
        description="Current final prescriptions only. Printing and trial lens handoffs do not record delivery."
        action={
          can(ctx, "readChart") ? (
            <Link className="button secondary" href="/prescriptions">
              Clinical prescription list
            </Link>
          ) : undefined
        }
      />
      <section className="card padded stack">
        <form method="get" className="form-grid" data-workspace-navigation="true">
          <label className="field">
            Find patient
            <input name="q" defaultValue={w.filters.q} maxLength={100} placeholder="Name or MRN" />
          </label>
          <label className="field">
            Prescription type
            <select name="kind" defaultValue={w.filters.kind}>
              <option value="ALL">All types</option>
              <option value="SPECTACLE">Spectacle</option>
              <option value="CONTACT_LENS">Contact lens</option>
            </select>
          </label>
          <label className="field">
            Release status
            <select name="state" defaultValue={w.filters.state}>
              <option value="PENDING">Awaiting paper release</option>
              <option value="RECORDED">Delivery recorded</option>
            </select>
          </label>
          <div className="button-group">
            <button className="button primary" type="submit">
              Apply filters
            </button>
            <Link className="button secondary" href="/prescriptions/releases">
              Reset
            </Link>
          </div>
        </form>
        <p role="status">
          {w.total} matching {w.filters.state === "PENDING" ? "pending" : "recorded"}{" "}
          {w.total === 1 ? "prescription" : "prescriptions"} · 25 per page
        </p>
      </section>
      <section className="card">
        {w.rows.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Patient</th>
                  <th>Type</th>
                  <th>Issued</th>
                  <th>Expires</th>
                  <th>Provider</th>
                  <th>Release</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {w.rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>
                        {r.patient.firstName} {r.patient.lastName}
                      </strong>
                      <p>
                        {r.patient.mrn} · DOB {birthDate(r.patient.dateOfBirth)}
                      </p>
                    </td>
                    <td>{r.kind === "CONTACT_LENS" ? "Contact lens" : "Spectacle"}</td>
                    <td>{date(r.issuedAt, ctx.timezone)}</td>
                    <td>{birthDate(r.expiresAt)}</td>
                    <td>{r.providerName}</td>
                    <td>
                      <Badge status={r.release ? "RELEASED" : "RELEASE_PENDING"} />
                      {r.release && (
                        <p>
                          {r.release.outcome.toLowerCase()} ·{" "}
                          {date(r.release.releasedAt, ctx.timezone)}
                        </p>
                      )}
                    </td>
                    <td>
                      <Link className="text-link" href={`/prescriptions/${r.id}/release`}>
                        {r.release ? "View delivery record" : "Review and release"}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            title="No matching release work"
            description="Change the filters to find a patient or view recorded delivery."
          />
        )}
      </section>
      <nav className="button-group" aria-label="Release queue pages">
        {w.filters.page > 1 && (
          <Link className="button secondary" href={href(w.filters.page - 1)}>
            Previous page
          </Link>
        )}
        {w.filters.page < w.pages && (
          <Link className="button secondary" href={href(w.filters.page + 1)}>
            Next page
          </Link>
        )}
      </nav>
    </div>
  );
}
