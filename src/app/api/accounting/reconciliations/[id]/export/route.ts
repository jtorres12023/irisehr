import { context } from "@/lib/auth";
import { reconciliationCsv } from "@/lib/accounting/reconciliation-service";
import { AccountingNotFoundError } from "@/lib/accounting/contract";
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await context();
  try {
    return new Response(await reconciliationCsv(ctx, (await params).id), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": "attachment; filename=reconciliation-exceptions.csv",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    return Response.json(
      {
        error:
          e instanceof AccountingNotFoundError
            ? "Saved reconciliation unavailable."
            : "Reconciliation export is unavailable for your role.",
      },
      {
        status: e instanceof AccountingNotFoundError ? 404 : 403,
        headers: { "Cache-Control": "private, no-store" },
      },
    );
  }
}
