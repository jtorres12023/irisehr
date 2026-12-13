import { context, can } from "@/lib/auth";
import { checkoutWorkspace } from "@/lib/collections/service";
import { CheckoutWorkspace } from "@/components/collections-workspace";
import { NoAccess } from "@/components/ui";
import { notFound } from "next/navigation";
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await context();
  if (!can(ctx, "collections")) return <NoAccess />;
  const id = (await params).id,
    w = await checkoutWorkspace(ctx, id).catch((e) => {
      if (e.message === "Patient not found.") notFound();
      throw e;
    });
  return <CheckoutWorkspace key={id} initial={w} />;
}
