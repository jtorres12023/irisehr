import Link from "next/link";
import { context } from "@/lib/auth";
import { purchasingWorkspace } from "@/lib/inventory/purchasing-service";
import { PurchasingWorkspace } from "@/components/purchasing-workspace";
import { PageHeading } from "@/components/ui";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string>>;
}) {
  const w = await purchasingWorkspace(await context(), await searchParams);
  return (
    <div className="billing-stack">
      <PageHeading
        title="Purchasing & receiving"
        description="Manual purchase orders, delivery receipts and outstanding stock."
        action={
          <Link href="/inventory" className="button secondary">
            Inventory catalog
          </Link>
        }
      />
      <PurchasingWorkspace w={w} />
    </div>
  );
}
