import Link from "next/link";
import { context } from "@/lib/auth";
import { PageHeading, NoAccess } from "@/components/ui";
import { ClockAccessError } from "@/lib/time-clock/service";
import { payTimeWorkspace } from "@/lib/time-clock/pay-workspace";
import { PayTime } from "@/components/pay-time";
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
      <div className="billing-stack timekeeping">
        <PageHeading
          title="Leave & holiday time review"
          description="Configure categories and holidays, review entries and preserve their approval evidence."
          action={
            <Link
              className="button secondary"
              href={
                "/timekeeping" + (q.employee ? "?employee=" + encodeURIComponent(q.employee) : "")
              }
            >
              Timesheet review
            </Link>
          }
        />
        <PayTime
          key={ctx.practiceId + JSON.stringify(q)}
          w={await payTimeWorkspace(ctx, q, true)}
        />
      </div>
    );
  } catch (e) {
    if (e instanceof ClockAccessError) return <NoAccess />;
    if (!(e instanceof Error)) throw e;
    return (
      <section className="card padded">
        <h2>Pay time unavailable</h2>
        <p role="alert">{e.message}</p>
        <Link href="/timekeeping">Timekeeping review</Link>
      </section>
    );
  }
}
