import Link from "next/link";
import { context } from "@/lib/auth";
import { PageHeading, NoAccess } from "@/components/ui";
import { ClockAccessError } from "@/lib/time-clock/service";
import { timesheetWorkspace } from "@/lib/time-clock/review-workspace";
import { Timesheets } from "@/components/timesheets";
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
          title="Timekeeping review"
          description="Independent correction decisions and approval of employee-submitted time."
          action={
            <Link href="/timesheets" className="button secondary">
              My timesheets
            </Link>
          }
        />
        <Timesheets
          key={ctx.practiceId + JSON.stringify(q)}
          w={await timesheetWorkspace(ctx, q, true)}
        />
      </div>
    );
  } catch (e) {
    if (e instanceof ClockAccessError) return <NoAccess />;
    if (!(e instanceof Error)) throw e;
    return (
      <section className="card padded">
        <h2>Timekeeping unavailable</h2>
        <p role="alert">{e.message}</p>
        <Link href="/time-clock">My time clock</Link>
      </section>
    );
  }
}
