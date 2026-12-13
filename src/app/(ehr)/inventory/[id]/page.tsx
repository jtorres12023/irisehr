import Link from "next/link";
import { notFound } from "next/navigation";
import { context } from "@/lib/auth";
import { inventoryDetail } from "@/lib/inventory/service";
import { InventoryItemDetail } from "@/components/inventory-workspace";
import { PageHeading } from "@/components/ui";
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string>>;
}) {
  const { id } = await params,
    w = await inventoryDetail(await context(), id, await searchParams).catch((error) => {
      if (
        error instanceof Error &&
        ["Inventory item unavailable.", "Stock record unavailable."].includes(error.message)
      )
        notFound();
      throw error;
    });
  return (
    <div className="billing-stack">
      <PageHeading
        title={w.item.name}
        description="Catalog details and attributed stock history."
        action={
          <Link href="/inventory" className="button secondary">
            Inventory catalog
          </Link>
        }
      />
      <InventoryItemDetail w={w} />
    </div>
  );
}
