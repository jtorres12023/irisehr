import { context, can } from "@/lib/auth";
import { claimWorkspace } from "@/lib/claims/service";
import { ClaimEditor } from "@/components/claim-workspace";
import { NoAccess } from "@/components/ui";
import { notFound } from "next/navigation";
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await context();
  if (!can(ctx, "claims")) return <NoAccess />;
  const w = await claimWorkspace(ctx, (await params).id).catch((e) => {
    if (e.message === "Claim not found.") notFound();
    throw e;
  });
  return <ClaimEditor key={w.claim.id} initial={w} admin={can(ctx, "billingAdjust")} />;
}
