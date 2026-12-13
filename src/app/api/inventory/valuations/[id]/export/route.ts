import { context } from "@/lib/auth";
import { valuationCsv } from "@/lib/inventory/valuation-service";
import { AccountingNotFoundError } from "@/lib/accounting/contract";
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await context();
  try {
    const kind = new URL(request.url).searchParams.get("kind") || "stocks";
    return new Response(await valuationCsv(ctx, (await params).id, kind), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="inventory-valuation-${kind}.csv"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    return Response.json(
      { error: "Valuation export unavailable." },
      {
        status: e instanceof AccountingNotFoundError ? 404 : 403,
        headers: { "Cache-Control": "private, no-store" },
      },
    );
  }
}
