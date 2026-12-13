import Link from "next/link";
import { context } from "@/lib/auth";
import { PageHeading, NoAccess } from "@/components/ui";
import { ClockAccessError } from "@/lib/time-clock/service";
import { timeExportWorkspace } from "@/lib/time-clock/export-service";
import { TimeExports } from "@/components/time-exports";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await context({ allowTimeClockOnly: true }),
    q = Object.fromEntries(
      Object.entries(await searchParams).map(([k, v]) => [
        k,
        Array.isArray(v) ? v[0] || "" : v || "",
      ]),
    );
  try {
    return (
      <div className="billing-stack timekeeping time-export-workspace">
        <PageHeading
          title="Time reports & exports"
          description="Compare recorded time with approved categories and preserve reviewed, provider-neutral export versions."
          action={
            <Link href="/timekeeping" className="button secondary">
              Timekeeping review
            </Link>
          }
        />
        <TimeExports
          key={ctx.practiceId + JSON.stringify(q)}
          w={await timeExportWorkspace(ctx, q)}
          defaultEmployee={q.employee || ""}
        />
      </div>
    );
  } catch (e) {
    if (e instanceof ClockAccessError) return <NoAccess />;
    if (!(e instanceof Error)) throw e;
    return (
      <section className="card padded">
        <h2>Time reports unavailable</h2>
        <p role="alert">{e.message}</p>
        <Link href="/timekeeping">Timekeeping review</Link>
      </section>
    );
  }
}
