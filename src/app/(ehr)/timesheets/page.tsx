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
          title="My timesheets"
          description="Request time corrections, acknowledge decisions and submit your recorded time."
          action={
            <Link href="/time-clock" className="button secondary">
              My time clock
            </Link>
          }
        />
        <Timesheets key={ctx.practiceId + JSON.stringify(q)} w={await timesheetWorkspace(ctx, q)} />
      </div>
    );
  } catch (e) {
    if (e instanceof ClockAccessError) return <NoAccess />;
    if (!(e instanceof Error)) throw e;
    return (
      <section className="card padded">
        <h2>Timesheets unavailable</h2>
        <p role="alert">{e.message}</p>
        <Link href="/time-clock">My time clock</Link>
      </section>
    );
  }
}
