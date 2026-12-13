import { portalContext } from "@/lib/portal/auth";
import { portalClinicalDocument } from "@/lib/clinical-portal/service";
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await portalContext(),
    { id } = await params;
  try {
    const file = await portalClinicalDocument(ctx, id);
    return new Response(new Uint8Array(file.bytes).buffer, {
      headers: {
        ...headers,
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${file.name}"`,
      },
    });
  } catch {
    return new Response("Clinical document unavailable", { status: 404, headers });
  }
}
