import { context, authorize } from "@/lib/auth";
import { remittanceSource } from "@/lib/remittances/service";
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await context();
  try {
    await authorize(ctx, "remittances");
  } catch {
    return new Response("Access denied", { status: 403 });
  }
  try {
    const source = await remittanceSource(ctx, (await params).id);
    return new Response(
      JSON.stringify({ format: "iris-remittance-sandbox-v1", ...source }, null, 2),
      {
        headers: {
          "Content-Type": "application/json",
          "Content-Disposition": `attachment; filename="remittance-${source.id}-sandbox.json"`,
          "Cache-Control": "no-store",
        },
      },
    );
  } catch {
    return new Response("Remittance not found", { status: 404 });
  }
}
