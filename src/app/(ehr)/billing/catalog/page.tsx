import { context, can } from "@/lib/auth";
import { billingCatalog } from "@/lib/billing/service";
import { CatalogEditor } from "@/components/billing-catalog";
import { PageHeading, NoAccess } from "@/components/ui";
export default async function Page() {
  const ctx = await context();
  if (!can(ctx, "billing")) return <NoAccess />;
  return (
    <>
      <PageHeading
        title="Services & fees"
        description="Local service catalog and date-effective USD prices. Existing invoice prices are preserved."
      />
      <CatalogEditor initial={await billingCatalog(ctx)} editable={can(ctx, "billingCatalog")} />
    </>
  );
}
