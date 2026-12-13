import Link from "next/link";
import { context, can } from "@/lib/auth";
import { billingDashboard } from "@/lib/billing/service";
import { money } from "@/lib/billing/contract";
import { PageHeading, NoAccess, Badge } from "@/components/ui";
import { StartInvoice } from "@/components/billing-editor";
export default async function Billing({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const ctx = await context();
  if (!can(ctx, "billing")) return <NoAccess />;
  const q = ((await searchParams).q || "").slice(0, 100),
    data = await billingDashboard(ctx, q);
  return (
    <>
      <PageHeading
        eyebrow="REVENUE WORKSPACE"
        title="Billing"
        description="Review completed services, issue invoices, and record payments received."
        action={
          <div className="billing-actions">
            <Link className="button secondary" href="/collections">
              Balances & follow-up
            </Link>
            <Link className="button secondary" href="/remittances">
              Remittances
            </Link>
            <Link className="button secondary" href="/claims">
              Claims
            </Link>
            <Link className="button secondary" href="/billing/catalog">
              Services & fees
            </Link>
            <Link className="button primary" href="/billing/new">
              New invoice
            </Link>
          </div>
        }
      />
      <form className="billing-search card padded">
        <label>
          Find billing records
          <input
            name="q"
            defaultValue={q}
            placeholder="Patient name or medical record number"
            maxLength={100}
          />
        </label>
        <button className="button secondary">Search</button>
      </form>
      <section className="card padded">
        <h2>Visits awaiting charge review</h2>
        <p className="muted">
          Signed visits only. Review the documented services before adding charges.
        </p>
        {data.moreVisits && (
          <p className="notice">
            Showing the most recent 100. Search for a patient to narrow the list.
          </p>
        )}
        {!data.visits.length && <p className="compact-empty">No signed visits awaiting review.</p>}
        {data.visits.map((v) => (
          <article className="billing-row" key={v.id}>
            <div>
              <Link href={`/patients/${v.patientId}/billing`}>
                <strong>
                  {v.patient.firstName} {v.patient.lastName}
                </strong>
              </Link>
              <p>
                {v.patient.mrn} · Visit {v.createdAt.slice(0, 10)} · {v.signedBy}
              </p>
              <p>Procedure text: {v.procedureCodes || "Not recorded"}</p>
            </div>
            <StartInvoice patientId={v.patientId} encounterId={v.id} />
          </article>
        ))}
      </section>
      <section className="card padded">
        <h2>Invoices</h2>
        {data.moreInvoices && (
          <p className="notice">
            Showing the most recent 100 invoices. Search for a patient to narrow the list.
          </p>
        )}
        {!data.invoices.length && <p className="compact-empty">No invoices yet.</p>}
        {data.invoices.map((i) => (
          <article className="billing-row" key={i.id}>
            <div>
              <Link href={`/billing/invoices/${i.id}`}>
                <strong>{i.number || "Draft invoice"}</strong>
              </Link>
              <p>
                {i.patient.firstName} {i.patient.lastName} · {i.patient.mrn}
              </p>
            </div>
            <Badge status={i.status} />
            <strong>{money(i.totalMinor)}</strong>
          </article>
        ))}
      </section>
    </>
  );
}
