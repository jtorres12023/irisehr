import { context, can } from "@/lib/auth";
import { downloadReferralPacket } from "@/lib/referrals/packet";
export async function GET(
  _: Request,
  { params }: { params: Promise<{ id: string; packetId: string }> },
) {
  const ctx = await context();
  if (!can(ctx, "readChart"))
    return new Response("Access denied", { status: 403, headers: { "Cache-Control": "no-store" } });
  try {
    const { id, packetId } = await params,
      bytes = await downloadReferralPacket(ctx, id, packetId);
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": 'attachment; filename="manual-referral-packet.zip"',
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response(
      "Packet unavailable or selected sources changed. Review the referral and prepare a new packet.",
      { status: 409, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
