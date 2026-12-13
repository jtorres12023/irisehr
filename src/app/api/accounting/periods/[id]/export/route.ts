import { context } from "@/lib/auth";
import { exportAccountingPeriod } from "@/lib/accounting/period-export";
import { AccountingNotFoundError } from "@/lib/accounting/contract";
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await context();
  try {
    const r = await exportAccountingPeriod(
      ctx,
      (await params).id,
      new URL(request.url).searchParams.get("kind") || "bundle",
    );
    return new Response(new Uint8Array(r.bytes), {
      headers: {
        "Content-Type": r.type,
        "Content-Disposition": `attachment; filename="${r.filename}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    return Response.json(
      {
        error:
          e instanceof AccountingNotFoundError
            ? "Period capture unavailable."
            : "Period export is unavailable for this request.",
      },
      {
        status: e instanceof AccountingNotFoundError ? 404 : 403,
        headers: { "Cache-Control": "private, no-store" },
      },
    );
  }
}
