import { context, can } from "@/lib/auth";
import { inventoryCsv } from "@/lib/inventory/reporting-service";
export async function GET(request: Request) {
  const ctx = await context();
  if (!can(ctx, "inventoryRead")) return new Response("Access denied", { status: 403 });
  const q = Object.fromEntries(new URL(request.url).searchParams),
    kind = q.kind || "balances";
  if (kind === "counts" && !can(ctx, "inventoryManage"))
    return new Response("Access denied", { status: 403 });
  try {
    return new Response(await inventoryCsv(ctx, q, kind), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="inventory-${["balances", "movements", "counts", "lots"].includes(kind) ? kind : "report"}.csv"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response("Inventory export unavailable. Review the report filters.", {
      status: 400,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
