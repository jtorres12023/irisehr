import Link from "next/link";
import { context, can } from "@/lib/auth";
import { PageHeading, NoAccess } from "@/components/ui";
import { AccountingNotFoundError } from "@/lib/accounting/contract";
import { reconciliationWorkspace } from "@/lib/accounting/reconciliation-workspace";
import { ReconciliationWorkspace } from "@/components/reconciliation-workspace";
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
          title="Reconciliation & daily checks"
          description="Source coverage, statement evidence and attributed open items."
          action={
            <>
              <Link href="/accounting/periods" className="button secondary">
                Period close & exports
              </Link>
              <Link href="/accounting" className="button secondary">
                Accounts & journals
              </Link>
            </>
          }
        />
        <ReconciliationWorkspace
          key={JSON.stringify([
            ctx.practiceId,
            q.run || "",
            q.statement || "",
            q.line || "",
            q.exceptionPage || "1",
            q.sourcePage || "1",
            q.rowPage || "1",
            q.runPage || "1",
            q.statementPage || "1",
            q.code || "",
          ])}
          w={await reconciliationWorkspace(ctx, q)}
        />
      </div>
    );
  } catch (e) {
    if (!(e instanceof AccountingNotFoundError)) throw e;
    return (
      <section className="card padded">
        <h2>Reconciliation unavailable</h2>
        <p role="alert">{e.message}</p>
        <Link href="/accounting/reconciliation">Return to reconciliation</Link>
      </section>
    );
  }
}
