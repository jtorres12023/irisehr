import Link from "next/link";
import { context, can } from "@/lib/auth";
import { inventoryWorkspace } from "@/lib/inventory/service";
import { InventoryCatalog } from "@/components/inventory-workspace";
import { PageHeading } from "@/components/ui";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string>>;
}) {
  const ctx = await context();
  const w = await inventoryWorkspace(ctx, await searchParams);
  return (
    <div className="billing-stack">
      <PageHeading
        title="Inventory"
        description="Catalog items, stock units and location balances."
        action={
          <div className="billing-actions">
            {can(ctx, "accounting") && (
              <Link className="button secondary" href="/inventory/valuation">
                Valuation & costs
              </Link>
            )}
            <Link className="button secondary" href="/inventory/reporting">
              Replenishment & reports
            </Link>
          </div>
        }
      />
      <InventoryCatalog w={w} />
    </div>
  );
}
