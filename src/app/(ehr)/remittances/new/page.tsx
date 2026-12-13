import { context, can } from "@/lib/auth";
import { remittanceTargets } from "@/lib/remittances/service";
import { RemittanceSimulator } from "@/components/remittance-workspace";
import { PageHeading, NoAccess } from "@/components/ui";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ submission?: string }>;
}) {
  const ctx = await context();
  if (!can(ctx, "remittances")) return <NoAccess />;
  return (
    <>
      <PageHeading
        title="Simulate remittance"
        description="Choose an accepted simulated claim and a local response scenario."
      />
      <RemittanceSimulator
        targets={await remittanceTargets(ctx)}
        initial={(await searchParams).submission || ""}
      />
    </>
  );
}
