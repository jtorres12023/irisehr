import { context, authorize } from "@/lib/auth";
import { claimSubmissionSource } from "@/lib/claims/service";
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await context();
  try {
    await authorize(ctx, "claims");
  } catch {
    return new Response("Access denied", { status: 403 });
  }
  try {
    const source = await claimSubmissionSource(ctx, (await params).id);
    return new Response(JSON.stringify({ format: "iris-claim-sandbox-v1", ...source }, null, 2), {
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="claim-${source.id}-sandbox.json"`,
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return new Response("Submission not found", { status: 404 });
  }
}
