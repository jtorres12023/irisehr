import Link from "next/link";
import { context } from "@/lib/auth";
import { staffingWorkspace } from "@/lib/staffing/service";
import { StaffingWorkspace } from "@/components/staffing-workspace";
import { PageHeading } from "@/components/ui";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string>>;
}) {
  const w = await staffingWorkspace(await context(), await searchParams);
  return (
    <div className="billing-stack">
      <PageHeading
        title="Staff & coverage"
        description="Who covers each duty, where and when."
        action={
          <div className="billing-actions">
            <Link className="button secondary" href="/time-clock">
              My time clock
            </Link>
            <Link className="button secondary" href="/staff/coverage">
              Coverage & handoffs
            </Link>
            <Link className="button secondary" href="/staff/planning">
              Weekly shifts & leave
            </Link>
          </div>
        }
      />
      <StaffingWorkspace w={w} />
    </div>
  );
}
