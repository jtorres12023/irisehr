import { context, authorize, audit } from "@/lib/auth";
import { inPractice } from "@/lib/db";
import { verifiedDocument, downloadableDocument } from "@/lib/documents";
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await context();
  try {
    await authorize(ctx, "readInsurance");
  } catch {
    return new Response("Access denied", { status: 403 });
  }
  const { id } = await params;
  const document = await downloadableDocument(ctx, id);
  if (!document) return new Response("Document unavailable or quarantined", { status: 404 });
  try {
    const bytes = await verifiedDocument(document);
    await inPractice(ctx.practiceId, (tx) => audit(tx, ctx, "DOCUMENT_DOWNLOADED", "Document", id));
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": document.mimeType,
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(document.name)}`,
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return new Response("Document integrity check failed", { status: 409 });
  }
}
