import Link from "next/link";
import { context, can } from "@/lib/auth";
import { PageHeading, NoAccess } from "@/components/ui";
import { valuationWorkspace } from "@/lib/inventory/valuation-service";
import { InventoryValuation } from "@/components/inventory-valuation";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await context();
  if (!can(ctx, "accounting")) return <NoAccess />;
  const q = Object.fromEntries(
    Object.entries(await searchParams).map(([k, v]) => [
      k,
      Array.isArray(v) ? v[0] || "" : v || "",
    ]),
  );
  try {
    return (
      <div className="billing-stack">
        <PageHeading
          title="Inventory valuation"
          description="FIFO cost evidence, known stock value and unresolved cost inputs."
          action={
            <Link href="/inventory" className="button secondary">
              Inventory
            </Link>
          }
        />
        <InventoryValuation key={JSON.stringify(q)} w={await valuationWorkspace(ctx, q)} />
      </div>
    );
  } catch (e) {
    if (
      !(e instanceof Error) ||
      !/unavailable|date|range|future|calendar|limit|exceeds|Unsupported/.test(e.message)
    )
      throw e;
    return (
      <section className="card padded">
        <h2>Valuation unavailable</h2>
        <p role="alert">{e.message}</p>
        <Link href="/inventory/valuation">Return to valuation</Link>
      </section>
    );
  }
}
