import { context, can } from "@/lib/auth";
import { remittanceWorkspace } from "@/lib/remittances/service";
import { RemittanceEditor } from "@/components/remittance-workspace";
import { NoAccess } from "@/components/ui";
import { notFound } from "next/navigation";
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await context();
  if (!can(ctx, "remittances")) return <NoAccess />;
  const w = await remittanceWorkspace(ctx, (await params).id).catch((e) => {
    if (e.message === "Remittance not found.") notFound();
    throw e;
  });
  return <RemittanceEditor key={w.remittance.id} initial={w} admin={can(ctx, "billingAdjust")} />;
}
