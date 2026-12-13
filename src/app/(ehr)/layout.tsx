import Link from "next/link";
import { context, can } from "@/lib/auth";
import { db } from "@/lib/db";
import { Navigation, Topbar } from "@/components/navigation";
export const dynamic = "force-dynamic";
export default async function EhrLayout({ children }: { children: React.ReactNode }) {
  const ctx = await context({ allowTimeClockOnly: true });
  const memberships = await db.membership.findMany({
    where: { userId: ctx.userId, active: true },
    include: { practice: true },
  });
  return (
    <div className="app-shell">
      <Navigation
        roles={ctx.roles}
        timekeepingManager={
          ctx.roles.includes("ADMIN") ||
          !!memberships.find((m) => m.practiceId === ctx.practiceId)?.timekeepingManager
        }
        name={ctx.name}
        practiceId={ctx.practiceId}
        practiceName={ctx.practiceName}
        memberships={memberships.map((m) => ({ id: m.practiceId, name: m.practice.name }))}
        admin={can(ctx, "settings")}
        clinical={can(ctx, "readChart")}
      />
      <div className="main-shell">
        <Topbar practiceName={ctx.practiceName} patients={can(ctx, "patients")} />
        <main className="page-content">{children}</main>
        <footer className="app-footer no-print">
          Iris Clinical Workspace{" "}
          <small className="event-time-footer">
            Some historical event times have an unverified timezone basis. Original values are
            retained.
            {can(ctx, "audit") && (
              <>
                {" "}
                <Link href="/settings/event-times">Time evidence</Link>
              </>
            )}
          </small>
          <span>
            {process.env.IRIS_RUN_CONTEXT === "demo" || process.env.IRIS_HOSTED_DEMO === "1" ? (
              <>
                Fictional practice · {process.env.IRIS_DEMO_MODE === "ROLLING" ? "Dated" : "Frozen"}{" "}
                {process.env.IRIS_DEMO_ANCHOR} ·{" "}
                <Link href={`/schedule?date=${process.env.IRIS_DEMO_ANCHOR}&view=day`}>
                  View sample clinic day
                </Link>{" "}
                · <Link href="/demo">Sample workflows</Link>
              </>
            ) : (
              "Development · v0.1"
            )}
          </span>
        </footer>
      </div>
    </div>
  );
}
