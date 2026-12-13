import Link from "next/link";
import { context } from "@/lib/auth";
import { inventoryReportingWorkspace } from "@/lib/inventory/reporting-service";
import { InventoryReporting } from "@/components/inventory-reporting";
import { PageHeading } from "@/components/ui";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string>>;
}) {
  const w = await inventoryReportingWorkspace(await context(), await searchParams);
  return (
    <div className="billing-stack">
      <PageHeading
        title="Replenishment & stock reports"
        description="Current stock, reorder guidance, lot expiry and ledger reconciliation."
        action={
          <Link className="button secondary" href="/inventory">
            Inventory catalog
          </Link>
        }
      />
      <InventoryReporting w={w} />
    </div>
  );
}
