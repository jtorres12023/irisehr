import { context, can } from "@/lib/auth";
import { orderCatalogWorkspace } from "@/lib/orders/service";
import { ClinicalOrderCatalog } from "@/components/clinical-order-catalog";
import { PageHeading, NoAccess } from "@/components/ui";
export default async function CatalogPage() {
  const ctx = await context();
  if (!can(ctx, "settings")) return <NoAccess />;
  const w = await orderCatalogWorkspace(ctx);
  return (
    <>
      <PageHeading
        eyebrow="Practice settings"
        title="Test order catalog"
        description="Versioned internal and external test definitions. Catalog changes do not alter existing orders."
      />
      <ClinicalOrderCatalog w={w} />
    </>
  );
}
