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
  const batch = await inPractice(ctx.practiceId, async (tx) => {
    const found = await tx.instrumentImport.findFirst({
      where: { id, practiceId: ctx.practiceId },
      select: { rawPayload: true },
    });
    if (found) await audit(tx, ctx, "INSTRUMENT_SOURCE_DOWNLOADED", "InstrumentImport", id);
    return found;
  });
  if (!batch) return new Response("Import not found", { status: 404 });
  return new Response(batch.rawPayload, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": `attachment; filename="instrument-${id}.txt"`,
      "Cache-Control": "no-store",
    },
  });
}
