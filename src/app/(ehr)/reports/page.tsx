import Link from "next/link";
import { context } from "@/lib/auth";
import { reportingWorkspace } from "@/lib/reporting/service";
import { ReportAccessError, ReportNotFoundError } from "@/lib/reporting/contract";
import { ReportingWorkspace } from "@/components/reporting-workspace";
import { PageHeading } from "@/components/ui";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const q = Object.fromEntries(
    Object.entries(await searchParams).map(([k, v]) => [
      k,
      Array.isArray(v) ? v[0] || "" : v || "",
    ]),
  );
  const ctx = await context();
  try {
    const w = await reportingWorkspace(ctx, q);
    return (
      <div className="billing-stack">
        <PageHeading
          title="Reports"
          description="Defined measures, saved snapshots and traceable source records."
        />
        <ReportingWorkspace w={w} />
      </div>
    );
  } catch (e) {
    if (!(e instanceof ReportAccessError) && !(e instanceof ReportNotFoundError)) throw e;
    return (
      <div className="billing-stack">
        <PageHeading title="Reports" />
        <section className="card padded">
          <h2>Saved report unavailable</h2>
          <p role="alert">{e.message}</p>
          <Link href="/reports" className="button secondary">
            Return to reports
          </Link>
        </section>
      </div>
    );
  }
}
