import Link from "next/link";
import { context, can } from "@/lib/auth";
import { orderInbox } from "@/lib/orders/follow-service";
import { followLabels } from "@/lib/orders/follow-contract";
import type { OrderData } from "@/lib/orders/contract";
import { PageHeading, NoAccess } from "@/components/ui";
import { Field } from "@/components/forms";
export default async function Inbox({
  searchParams,
}: {
  searchParams: Promise<Record<string, string>>;
}) {
  const ctx = await context();
  if (!can(ctx, "readChart")) return <NoAccess />;
  const w = await orderInbox(ctx, await searchParams),
    f = w.filters,
    url = (page: number) => `/orders?${new URLSearchParams({ ...f, page: String(page) })}`;
  return (
    <>
      <PageHeading
        eyebrow="Clinical work"
        title="Results & follow-through"
        action={
          <Link href="/referrals" className="button secondary">
            Referrals & outside records
          </Link>
        }
        description="Result receipt, clinician acknowledgment and actual patient communication remain separate."
      />
      <section className="card padded stack">
        <form action="/orders" className="form-grid" data-workspace-navigation>
          <Field label="Patient name, MRN or test">
            <input name="q" defaultValue={f.q} maxLength={100} />
          </Field>
          <Field label="Owner scope">
            <select name="scope" defaultValue={f.scope}>
              <option value="TEAM">Team</option>
              <option value="MINE">Mine</option>
              <option value="UNASSIGNED">Unassigned / inactive owner</option>
            </select>
          </Field>
          <Field label="Workflow stage">
            <select name="stage" defaultValue={f.stage}>
              <option value="ACTIVE">Outstanding work</option>
              <option value="ALL">All history</option>
              {Object.entries(followLabels).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
          <label className="check">
            <input type="checkbox" name="overdue" value="yes" defaultChecked={!!f.overdue} />
            Overdue only (clinic date)
          </label>
          <button type="submit" className="button secondary">
            Find orders
          </button>
        </form>
        <h2>{w.total} matching orders</h2>
        <p>
          Urgent orders appear first, then overdue and earliest due work. Labels do not dispatch
          alerts.
        </p>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Patient / test</th>
                <th>Stage</th>
                <th>Owner</th>
                <th>Due / priority</th>
              </tr>
            </thead>
            <tbody>
              {w.rows.map((r) => {
                const d = r.order.data as OrderData;
                return (
                  <tr key={r.order.id}>
                    <td>
                      <Link href={`/patients/${r.patient.id}/orders?order=${r.order.id}`}>
                        {r.patient.firstName} {r.patient.lastName}
                      </Link>
                      <p>
                        {r.patient.mrn} · {d.catalog.name} · {d.eye}
                      </p>
                    </td>
                    <td>{followLabels[r.stage]}</td>
                    <td>{r.owner?.name ?? "Unassigned"}</td>
                    <td>
                      {r.dueOn || "No date set"}
                      {r.overdue && <strong> · Overdue</strong>}
                      <p>{d.priority.toLowerCase()}</p>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!w.rows.length && <p>No orders match these filters.</p>}
        <nav className="button-group" aria-label="Order inbox pages">
          <span>
            Page {f.page} · {w.total} orders
          </span>
          {f.page > 1 && <Link href={url(f.page - 1)}>Previous orders</Link>}
          {f.page * 25 < w.total && <Link href={url(f.page + 1)}>Next orders</Link>}
        </nav>
      </section>
    </>
  );
}
