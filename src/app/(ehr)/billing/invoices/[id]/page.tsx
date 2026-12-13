import { context, can } from "@/lib/auth";
import { invoiceWorkspace } from "@/lib/billing/service";
import { InvoiceEditor } from "@/components/billing-editor";
import { NoAccess } from "@/components/ui";
import { notFound } from "next/navigation";
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await context();
  if (!can(ctx, "billing")) return <NoAccess />;
  const id = (await params).id;
  const w = await invoiceWorkspace(ctx, id).catch((e) => {
    if (e.message === "Invoice not found.") notFound();
    throw e;
  });
  return (
    <InvoiceEditor
      key={w.invoice.id}
      initial={w}
      adjust={can(ctx, "billingAdjust")}
      today={new Intl.DateTimeFormat("en-CA", {
        timeZone: ctx.timezone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date())}
    />
  );
}
