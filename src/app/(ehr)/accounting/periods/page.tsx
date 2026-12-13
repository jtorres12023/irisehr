import Link from "next/link";
import { context, can } from "@/lib/auth";
import { PageHeading, NoAccess } from "@/components/ui";
import { AccountingNotFoundError } from "@/lib/accounting/contract";
import { accountingPeriodsWorkspace } from "@/lib/accounting/period-workspace";
import { AccountingPeriods } from "@/components/accounting-periods";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await context();
  if (!can(ctx, "accounting")) return <NoAccess />;
  const q = Object.fromEntries(
    Object.entries(await searchParams).map(([k, v]) => [
      k,
      Array.isArray(v) ? v[0] || "" : v || "",
    ]),
  );
  try {
    return (
      <div className="billing-stack">
        <PageHeading
          title="Period close & exports"
          description="Review financial evidence, preserve a capture and control changes to closed dates."
          action={
            <Link className="button secondary" href="/accounting/reconciliation">
              Reconciliation
            </Link>
          }
        />
        <AccountingPeriods key={JSON.stringify(q)} w={await accountingPeriodsWorkspace(ctx, q)} />
      </div>
    );
  } catch (e) {
    if (!(e instanceof AccountingNotFoundError)) throw e;
    return (
      <section className="card padded">
        <h2>Period unavailable</h2>
        <p role="alert">{e.message}</p>
        <Link href="/accounting/periods">Return to periods</Link>
      </section>
    );
  }
}
