import Link from "next/link";
import { notFound } from "next/navigation";
import { context } from "@/lib/auth";
import { stockOperationsWorkspace } from "@/lib/inventory/operations-service";
import { StockOperations } from "@/components/stock-operations";
import { PageHeading } from "@/components/ui";
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string>>;
}) {
  const { id } = await params,
    w = await stockOperationsWorkspace(await context(), id, await searchParams).catch((error) => {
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
        title="Stock operations"
        description={`${w.item.sku} · ${w.item.name}`}
        action={
          <Link className="button secondary" href={`/inventory/${id}`}>
            Item & ledger
          </Link>
        }
      />
      <StockOperations key={w.selectedStock} w={w} />
    </div>
  );
}
