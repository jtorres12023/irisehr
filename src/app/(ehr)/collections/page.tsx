import Link from "next/link";
import { context, can } from "@/lib/auth";
import { collectionsQueue } from "@/lib/collections/service";
import { money } from "@/lib/billing/contract";
import { taskLabels } from "@/lib/collections/contract";
import { PageHeading, NoAccess } from "@/components/ui";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; filter?: string }>;
}) {
  const ctx = await context();
  if (!can(ctx, "collections")) return <NoAccess />;
  const p = await searchParams,
    q = (p.q || "").slice(0, 100),
    filter = ["patient", "insurance", "tasks", "holds", "all"].includes(p.filter || "")
      ? p.filter!
      : "patient",
    data = await collectionsQueue(ctx, q, filter);
  return (
    <>
      <PageHeading
        title="Balances & follow-up"
        eyebrow="BILLING"
        description={`Responsibility age as of ${data.today}. Age is measured from posting, not contractual delinquency.`}
        action={
          <Link href="/billing" className="button secondary">
            Billing workspace
          </Link>
        }
      />
      <form className="billing-search card padded">
        <label>
          Find an account
          <input
            name="q"
            maxLength={100}
            defaultValue={q}
            placeholder="Patient name or medical record number"
          />
        </label>
        <label>
          Show
          <select name="filter" aria-label="Show" defaultValue={filter}>
            <option value="patient">Patient balances</option>
            <option value="insurance">Insurance pending</option>
            <option value="tasks">Open staff tasks</option>
            <option value="holds">Statement holds</option>
            <option value="all">All accounts</option>
          </select>
        </label>
        <button className="button secondary">Search</button>
      </form>
      <section className="card padded">
        <h2>Account work queue</h2>
        {data.more && (
          <p className="notice">
            This view is limited to 100 results from up to 200 matching accounts. Narrow the patient
            search to locate additional records.
          </p>
        )}
        {!data.rows.length && <p>No accounts match this view.</p>}
        {data.rows.map((r) => (
          <article className="billing-row" key={r.patient.id}>
            <div>
              <Link href={`/patients/${r.patient.id}/checkout`}>
                <strong>
                  {r.patient.firstName} {r.patient.lastName}
                </strong>
              </Link>
              <p>
                {r.patient.mrn} · Patient {money(r.summary.patientMinor)} · Insurance pending{" "}
                {money(r.summary.insuranceMinor)} · Credit {money(r.summary.creditMinor)}
              </p>
              <p>
                Additional payment requested {money(r.summary.requestedMinor)} · Disputed{" "}
                {money(r.summary.heldMinor)} · Deferred {money(r.summary.deferredMinor)}
              </p>
              <p>
                Patient age 0–30 / 31–60 / 61–90 / 91+:{" "}
                {r.summary.patientAging.map(money).join(" / ")}
              </p>
              {r.tasks.map((t) => (
                <p key={t.id}>
                  {taskLabels[t.kind as keyof typeof taskLabels]} · {t.title} ·{" "}
                  {t.assigneeName || "Unassigned"} · {t.dueOn}
                  {t.dueOn < data.today ? " · staff task overdue" : ""}
                </p>
              ))}
            </div>
            <Link href={`/patients/${r.patient.id}/checkout`} className="button secondary">
              Open checkout
            </Link>
          </article>
        ))}
      </section>
    </>
  );
}
