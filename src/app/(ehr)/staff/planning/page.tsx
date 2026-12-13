import Link from "next/link";
import { context } from "@/lib/auth";
import { planningWorkspace } from "@/lib/staffing/planning-service";
import { ShiftPlanner } from "@/components/shift-planner";
import { PageHeading } from "@/components/ui";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string>>;
}) {
  const w = await planningWorkspace(await context(), await searchParams);
  return (
    <div className="billing-stack">
      <PageHeading
        title="Shift planning"
        description="Weekly rosters, availability and leave."
        action={
          <Link className="button secondary" href="/staff">
            Daily coverage & staff
          </Link>
        }
      />
      <ShiftPlanner w={w} />
    </div>
  );
}
