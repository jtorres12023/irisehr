import { context, can } from "@/lib/auth";
import { opticalLabPacket } from "@/lib/optical/packet";
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await context();
  if (!can(ctx, "billing")) return new Response("Access denied", { status: 403 });
  try {
    const pdf = await opticalLabPacket(ctx, (await params).id);
    return new Response(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": 'attachment; filename="optical-manual-lab-packet.pdf"',
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response(
      "A current prescription and active issued optical order are required for a manual lab packet.",
      { status: 409, headers: { "Cache-Control": "no-store" } },
    );
  }
}
