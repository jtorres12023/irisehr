import Link from "next/link";
import { context, can } from "@/lib/auth";
import { PageHeading, NoAccess } from "@/components/ui";
import { AccountingWorkspace } from "@/components/accounting-workspace";
import { accountingWorkspace } from "@/lib/accounting/service";
import { AccountingNotFoundError } from "@/lib/accounting/contract";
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
          title="Accounting"
          description="Reviewed account mappings and source-backed, balanced journals."
          action={
            <>
              <Link className="button secondary" href="/inventory/valuation">
                Inventory valuation
              </Link>
              <Link className="button secondary" href="/accounting/periods">
                Period close & exports
              </Link>
              <Link className="button secondary" href="/accounting/reconciliation">
                Reconciliation & daily checks
              </Link>
            </>
          }
        />
        <AccountingWorkspace
          key={ctx.practiceId + ":" + (q.source || "")}
          w={await accountingWorkspace(ctx, q)}
        />
      </div>
    );
  } catch (e) {
    if (
      !(e instanceof AccountingNotFoundError) &&
      !(
        e instanceof Error &&
        /clinic dates|date range|valid calendar|future|timezone/.test(e.message)
      )
    )
      throw e;
    return (
      <div className="billing-stack">
        <PageHeading title="Accounting" />
        <section className="card padded">
          <p role="alert">{e.message}</p>
          <Link href="/accounting">Return to accounting</Link>
        </section>
      </div>
    );
  }
}
