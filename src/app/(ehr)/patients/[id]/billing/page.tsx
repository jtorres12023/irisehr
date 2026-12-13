import Link from "next/link";
import { context, can } from "@/lib/auth";
import { billingAccount } from "@/lib/billing/service";
import { LedgerPanel } from "@/components/billing-ledger";
import { PageHeading, NoAccess } from "@/components/ui";
import { notFound } from "next/navigation";
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await context();
  if (!can(ctx, "billing")) return <NoAccess />;
  const { id } = await params;
  const a = await billingAccount(ctx, id).catch((e) => {
    if (e.message === "Patient not found.") notFound();
    throw e;
  });
  return (
    <>
      <PageHeading
        eyebrow={a.patient.mrn}
        title={`${a.patient.firstName} ${a.patient.lastName} · Account`}
        description={`DOB ${a.patient.dateOfBirth}`}
        action={
          <div className="billing-actions">
            <Link href={`/patients/${id}/portal`} className="button secondary">
              Portal access & questions
            </Link>
            <Link href={`/patients/${id}/checkout`} className="button secondary">
              Checkout & statements
            </Link>
            <Link href={`/patients/${id}`} className="button secondary">
              Patient details
            </Link>
            <Link href={`/billing/new?patient=${id}`} className="button primary">
              New invoice
            </Link>
          </div>
        }
      />
      <LedgerPanel key={id} initial={a} adjust={can(ctx, "billingAdjust")} />
    </>
  );
}
