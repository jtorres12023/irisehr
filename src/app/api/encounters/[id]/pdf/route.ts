import { context, authorize, audit } from "@/lib/auth";
import { inPractice } from "@/lib/db";
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await context();
  try {
    await authorize(ctx, "readChart");
  } catch {
    return new Response("Access denied", { status: 403 });
  }
  const { id } = await params;
  const encounter = await inPractice(ctx.practiceId, async (tx) => {
    const e = await tx.encounter.findFirst({
      where: { id, practiceId: ctx.practiceId, status: "SIGNED" },
      select: { signedPdf: true },
    });
    if (e) await audit(tx, ctx, "SIGNED_PDF_DOWNLOADED", "Encounter", id);
    return e;
  });
  if (!encounter?.signedPdf) return new Response("Signed PDF not found", { status: 404 });
  return new Response(new Uint8Array(encounter.signedPdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="signed-chart-${id}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
