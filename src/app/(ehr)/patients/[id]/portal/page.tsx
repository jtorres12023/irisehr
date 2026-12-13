import { context, can } from "@/lib/auth";
import { portalManagement } from "@/lib/portal/service";
import { PortalManagement } from "@/components/portal-management";
import { NoAccess } from "@/components/ui";
import { notFound } from "next/navigation";
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await context();
  if (!can(ctx, "portalManage")) return <NoAccess />;
  const w = await portalManagement(ctx, (await params).id).catch((e) => {
    if (e.message === "Patient not found.") notFound();
    throw e;
  });
  return <PortalManagement initial={w} />;
}
