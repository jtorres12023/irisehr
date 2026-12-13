import Link from "next/link";
import { context, can } from "@/lib/auth";
import { opticalList } from "@/lib/optical/service";
import { PageHeading, NoAccess, Badge, Empty } from "@/components/ui";
import { date } from "@/lib/format";
import { money } from "@/lib/billing/contract";
import type { OpticalData } from "@/lib/optical/contract";
export default async function Optical({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const ctx = await context();
  if (!can(ctx, "billing")) return <NoAccess />;
  const q = await searchParams,
    w = await opticalList(ctx, {
      q: q.q ?? "",
      patient: q.patient ?? "",
      state: q.state ?? "ACTIVE",
      page: q.page ?? 1,
    });
  const page = (n: number) => "/optical?" + new URLSearchParams({ ...w.filters, page: String(n) });
  return (
    <div className="stack">
      <PageHeading
        eyebrow="OPTICAL DISPENSING"
        title="Quotes, orders and fulfillment"
        description="Quotes do not post sales. Issue reserves stock; delivery records the physical stock movement."
        action={
          <Link
            className="button primary"
            href={`/optical/new${w.filters.patient ? "?patient=" + w.filters.patient : ""}`}
          >
            New optical quote
          </Link>
        }
      />
      <section className="card padded">
        <form method="get" className="form-grid">
          <label className="field">
            Patient name or MRN
            <input name="q" maxLength={100} defaultValue={w.filters.q} />
          </label>
          <input type="hidden" name="patient" value={w.filters.patient} />
          <label className="field">
            Order state
            <select name="state" defaultValue={w.filters.state}>
              {[
                "ACTIVE",
                "ALL",
                "QUOTE",
                "ORDERED",
                "IN_LAB",
                "READY",
                "DELIVERED",
                "CANCELLED",
                "RETURNED",
              ].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <button className="button secondary" type="submit">
            Find optical orders
          </button>
        </form>
        <p>{w.total} matching orders · 25 per page</p>
      </section>
      <section className="card">
        {w.rows.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Patient</th>
                  <th>Order</th>
                  <th>Status</th>
                  <th>Quoted / issued total</th>
                  <th>Created</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {w.rows.map((o) => (
                  <tr key={o.id}>
                    <td>
                      <strong>
                        {o.patient.firstName} {o.patient.lastName}
                      </strong>
                      <p>{o.patient.mrn}</p>
                    </td>
                    <td>
                      {o.id.slice(-8)}
                      {o.remakeOfId && " · Remake"}
                    </td>
                    <td>
                      <Badge status={o.status} />
                    </td>
                    <td>{money((o.data as unknown as OpticalData).totalMinor)}</td>
                    <td>{date(o.createdAt, ctx.timezone)}</td>
                    <td>
                      <Link className="text-link" href={`/optical/${o.id}`}>
                        Open optical order
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            title="No matching optical orders"
            description="Create a prescription-bound quote from a patient chart or choose a patient above."
          />
        )}
      </section>
      <nav className="button-group" aria-label="Optical order pages">
        {w.filters.page > 1 && (
          <Link className="button secondary" href={page(w.filters.page - 1)}>
            Previous page
          </Link>
        )}
        {w.filters.page * 25 < w.total && (
          <Link className="button secondary" href={page(w.filters.page + 1)}>
            Next page
          </Link>
        )}
      </nav>
    </div>
  );
}
