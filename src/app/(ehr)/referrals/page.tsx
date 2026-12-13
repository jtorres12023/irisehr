import Link from "next/link";
import { context, can } from "@/lib/auth";
import { referralInbox } from "@/lib/referrals/service";
import { referralLabels, type ReferralData } from "@/lib/referrals/contract";
import { PageHeading, NoAccess } from "@/components/ui";
import { Field } from "@/components/forms";
export default async function ReferralInbox({
  searchParams,
}: {
  searchParams: Promise<Record<string, string>>;
}) {
  const ctx = await context();
  if (!can(ctx, "readChart")) return <NoAccess />;
  const w = await referralInbox(ctx, await searchParams),
    f = w.filters,
    url = (page: number) => `/referrals?${new URLSearchParams({ ...f, page: String(page) })}`;
  return (
    <>
      <PageHeading
        eyebrow="Clinical coordination"
        title="Referrals & outside records"
        description="Track outgoing requests and missing outside responses. Packet preparation does not confirm delivery."
        action={
          <Link href="/orders" className="button secondary">
            Results & follow-through
          </Link>
        }
      />
      <section className="card padded stack">
        <form action="/referrals" className="form-grid" data-workspace-navigation>
          <Field label="Patient name, MRN or destination">
            <input name="q" defaultValue={f.q} maxLength={100} />
          </Field>
          <Field label="Referral owner scope">
            <select name="scope" defaultValue={f.scope}>
              <option value="TEAM">Team</option>
              <option value="MINE">Mine</option>
              <option value="UNASSIGNED">Unassigned / inactive owner</option>
            </select>
          </Field>
          <Field label="Referral stage">
            <select name="stage" defaultValue={f.stage}>
              <option value="ACTIVE">Outstanding referrals</option>
              <option value="ALL">All history</option>
              {Object.entries(referralLabels).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
          <label className="check">
            <input name="overdue" type="checkbox" value="yes" defaultChecked={!!f.overdue} />
            Overdue only
          </label>
          <button className="button secondary">Find referrals</button>
        </form>
        <h2>{w.total} matching referrals</h2>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Patient / destination</th>
                <th>Stage</th>
                <th>Owner / due</th>
              </tr>
            </thead>
            <tbody>
              {w.rows.map((r) => {
                const d = r.referral.data as ReferralData;
                return (
                  <tr key={r.referral.id}>
                    <td>
                      <Link href={`/patients/${r.patient.id}/referrals?referral=${r.referral.id}`}>
                        {r.patient.firstName} {r.patient.lastName}
                      </Link>
                      <p>
                        {r.patient.mrn} · {d.destination.name} · {d.destination.specialty}
                      </p>
                    </td>
                    <td>{referralLabels[r.stage]}</td>
                    <td>
                      {r.owner?.name ?? "Unassigned"}
                      <p>
                        {r.dueOn || "No date set"}
                        {r.overdue && r.active && " · Overdue"}
                      </p>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!w.rows.length && <p>No referrals match these filters.</p>}
        <nav className="button-group" aria-label="Referral pages">
          <span>
            Page {f.page} · {w.total} referrals
          </span>
          {f.page > 1 && <Link href={url(f.page - 1)}>Previous referrals</Link>}
          {f.page * 25 < w.total && <Link href={url(f.page + 1)}>Next referrals</Link>}
        </nav>
      </section>
    </>
  );
}
