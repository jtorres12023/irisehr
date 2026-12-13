import { context, authorize } from "@/lib/auth";
import { statementFile } from "@/lib/collections/service";
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await context();
  try {
    await authorize(ctx, "collections");
  } catch {
    return new Response("Access denied", { status: 403 });
  }
  try {
    const file = await statementFile(ctx, (await params).id, "PDF");
    return new Response(file.bytes, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${file.name}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return new Response("Statement not found", { status: 404 });
  }
}
