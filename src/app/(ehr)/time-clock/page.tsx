import Link from "next/link";
import { context } from "@/lib/auth";
import { PageHeading, NoAccess } from "@/components/ui";
import { ClockAccessError, timeClockWorkspace } from "@/lib/time-clock/service";
import { TimeClock } from "@/components/time-clock";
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
    const w = await timeClockWorkspace(ctx, q);
    return (
      <div className="billing-stack time-clock">
        <PageHeading
          title="My time clock"
          description="Record your work and breaks with your individual staff account."
          action={
            <Link className="button secondary" href="/timesheets">
              My timesheets & corrections
            </Link>
          }
        />
        <TimeClock
          key={`${ctx.practiceId}:${ctx.userId}:${w.current?.id || "OUT"}:${w.current?.version || 0}:${JSON.stringify(q)}`}
          w={w}
        />
      </div>
    );
  } catch (e) {
    if (e instanceof ClockAccessError) return <NoAccess />;
    if (!(e instanceof Error)) throw e;
    return (
      <section className="card padded">
        <h2>Time clock unavailable</h2>
        <p role="alert">{e.message}</p>
        <Link href="/time-clock">Return to my time clock</Link>
      </section>
    );
  }
}
