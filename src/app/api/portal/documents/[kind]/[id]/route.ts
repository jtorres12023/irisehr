import { portalContext } from "@/lib/portal/auth";
import { portalDocument } from "@/lib/portal/service";
export async function GET(
  _: Request,
  { params }: { params: Promise<{ kind: string; id: string }> },
) {
  const ctx = await portalContext(),
    { kind, id } = await params;
  if (kind !== "statement" && kind !== "receipt") return new Response("Not found", { status: 404 });
  try {
    const file = await portalDocument(ctx, kind, id);
    return new Response(new Uint8Array(file.bytes).buffer, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${file.name}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return new Response("Document not found", { status: 404 });
  }
}
