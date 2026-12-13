import { context, authorize } from "@/lib/auth";
import { billingPdf } from "@/lib/billing/service";
export async function GET(
  _: Request,
  { params }: { params: Promise<{ kind: string; id: string }> },
) {
  const ctx = await context();
  try {
    await authorize(ctx, "billing");
  } catch {
    return new Response("Access denied", { status: 403 });
  }
  const { kind, id } = await params;
  if (!["invoice", "receipt"].includes(kind)) return new Response("Not found", { status: 404 });
  try {
    const file = await billingPdf(ctx, kind === "invoice" ? "INVOICE" : "RECEIPT", id);
    return new Response(new Uint8Array(file.bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${file.name}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return new Response("PDF not found", { status: 404 });
  }
}
