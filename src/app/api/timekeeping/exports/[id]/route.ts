import { context } from "@/lib/auth";
import { downloadTimeExport } from "@/lib/time-clock/export-service";
import { TimeExportNotFoundError } from "@/lib/time-clock/export-contract";
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await context({ allowTimeClockOnly: true });
  try {
    const r = await downloadTimeExport(
      ctx,
      (await params).id,
      new URL(request.url).searchParams.get("kind") || "bundle",
    );
    return new Response(new Uint8Array(r.bytes), {
      headers: {
        "Content-Type": r.type,
        "Content-Disposition": `attachment; filename="${r.filename}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    return Response.json(
      { error: "Timekeeping export unavailable." },
      {
        status: e instanceof TimeExportNotFoundError ? 404 : 403,
        headers: { "Cache-Control": "private, no-store" },
      },
    );
  }
}
