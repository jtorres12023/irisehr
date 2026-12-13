import Link from "next/link";
import { context, can } from "@/lib/auth";
import { remittanceInbox } from "@/lib/remittances/service";
import { PageHeading, Badge, NoAccess } from "@/components/ui";
import { money } from "@/lib/billing/contract";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; filter?: string }>;
}) {
  const ctx = await context();
  if (!can(ctx, "remittances")) return <NoAccess />;
  const p = await searchParams,
    q = (p.q || "").slice(0, 100),
    filter = ["attention", "all", "exceptions", "posted"].includes(p.filter || "")
      ? p.filter!
      : "attention",
    data = await remittanceInbox(ctx, q, filter);
  return (
    <>
      <PageHeading
        title="Remittance inbox"
        eyebrow="BILLING · SANDBOX"
        description="Review payer-reported payments, adjustments, denials, and responsibility before posting."
        action={
          <Link href="/remittances/new" className="button primary">
            Simulate remittance
          </Link>
        }
      />
      <div className="billing-actions">
        <Link href="/billing">Billing workspace</Link>
        <Link href="/claims">Claims queue</Link>
      </div>
      <p className="notice">
        Local simulation only. Posting changes this synthetic ledger; no money is collected,
        transferred, or refunded.
      </p>
      <form className="billing-search card padded">
        <label>
          Find remittances
          <input
            name="q"
            maxLength={100}
            defaultValue={q}
            placeholder="Patient name or medical record number"
          />
        </label>
        <label>
          Show
          <select aria-label="Show" name="filter" defaultValue={filter}>
            <option value="attention">Needs attention</option>
            <option value="all">All remittances</option>
            <option value="exceptions">Source exceptions</option>
            <option value="posted">Posted</option>
          </select>
        </label>
        <button className="button secondary">Search</button>
      </form>
      <section className="card padded">
        <h2>{filter === "attention" ? "Needs review or follow-up" : "Remittances"}</h2>
        {data.more && (
          <p className="notice">
            This view is limited. Search for a patient or narrow the filter to locate older records.
          </p>
        )}
        {!data.rows.length && <p>No remittances match this view.</p>}
        {data.rows.map((r) => (
          <article className="billing-row" key={r.id}>
            <div>
              <Link href={`/remittances/${r.id}`}>
                <strong>{r.reference}</strong>
              </Link>
              <p>
                {r.matched ? "Matched" : "Requested for; report not matched"} ·{" "}
                {r.patient.firstName} {r.patient.lastName} · {r.patient.mrn} · {r.invoiceNumber}
              </p>
              {r.exceptionReason && <p>{r.exceptionReason}</p>}
              {r.totals && (
                <p>
                  Payer payment {money(r.totals.paidMinor)} · Patient responsibility{" "}
                  {money(r.totals.patientMinor)} · Unresolved {money(r.totals.unresolvedMinor)}
                </p>
              )}
            </div>
            <Badge status={r.status} />
          </article>
        ))}
      </section>
    </>
  );
}
