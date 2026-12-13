import Link from "next/link";
import { context, can } from "@/lib/auth";
import { claimsQueue } from "@/lib/claims/service";
import { PageHeading, NoAccess, Badge } from "@/components/ui";
import { ClaimStarter } from "@/components/claim-workspace";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string }>;
}) {
  const ctx = await context();
  if (!can(ctx, "claims")) return <NoAccess />;
  const p = await searchParams,
    q = (p.q || "").slice(0, 100),
    statuses = ["ALL", "DRAFT", "REVIEWED", "QUEUED", "REJECTED", "ACCEPTED", "UNKNOWN", "CLOSED"],
    status = statuses.includes(p.status || "") ? p.status! : "ALL",
    data = await claimsQueue(ctx, q, status);
  return (
    <>
      <PageHeading
        title="Claims"
        eyebrow="BILLING · SANDBOX"
        description="Prepare and review claims, then exercise the local clearinghouse simulator."
        action={
          <Link href="/billing" className="button secondary">
            Billing workspace
          </Link>
        }
      />
      <p className="notice">
        Local simulation only. No claim is sent to a clearinghouse or payer. Acceptance does not
        establish benefits, adjudication, or payment.
      </p>
      <form className="billing-search card padded">
        <label>
          Find claims
          <input
            name="q"
            maxLength={100}
            defaultValue={q}
            placeholder="Patient name or medical record number"
          />
        </label>
        <label>
          Status
          <select name="status" aria-label="Status" defaultValue={status}>
            {statuses.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <button className="button secondary">Search</button>
      </form>
      <section className="card padded">
        <h2>Claim work queue</h2>
        {data.moreClaims && (
          <p className="notice">Showing the latest 100. Search for a patient to narrow the list.</p>
        )}
        {!data.claims.length && <p>No claims match this view.</p>}
        {data.claims.map((c) => (
          <article className="billing-row" key={c.id}>
            <div>
              <Link href={`/claims/${c.id}`}>
                <strong>
                  {c.invoice.number} · {c.invoice.patient.firstName} {c.invoice.patient.lastName}
                </strong>
              </Link>
              <p>
                {c.invoice.patient.mrn} · Updated {new Date(c.updatedAt).toLocaleString()}
              </p>
            </div>
            <Badge status={c.status} />
          </article>
        ))}
      </section>
      <section className="card padded">
        <h2>Invoices available for claim preparation</h2>
        <p className="muted">
          Issued invoices with insurance-pending services. Preparation validates current charges and
          coverage.
        </p>
        {data.moreReady && <p>Showing the latest 100 invoices. Search to narrow the list.</p>}
        {!data.ready.length && <p>No invoices awaiting claim preparation.</p>}
        {data.ready.map((i) => (
          <article key={i.id} className="billing-row">
            <div>
              <strong>
                {i.number} · {i.patient.firstName} {i.patient.lastName}
              </strong>
              <p>{i.patient.mrn}</p>
            </div>
            <ClaimStarter invoiceId={i.id} />
          </article>
        ))}
      </section>
    </>
  );
}
