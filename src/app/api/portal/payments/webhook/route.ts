import { receivePaymentEvent } from "@/lib/portal/payments";
export async function POST(request: Request) {
  const secret = process.env.PORTAL_PAYMENT_WEBHOOK_SECRET;
  if (!secret) return new Response("Sandbox webhook is not configured", { status: 503 });
  try {
    const reader = request.body?.getReader();
    if (!reader) return new Response("Missing body", { status: 400 });
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 16384) {
        await reader.cancel();
        return new Response("Payload too large", { status: 413 });
      }
      chunks.push(value);
    }
    await receivePaymentEvent(
      Buffer.concat(chunks).toString("utf8"),
      request.headers.get("x-iris-timestamp") || "",
      request.headers.get("x-iris-signature") || "",
      secret,
    );
    return Response.json({ received: true }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return new Response("Callback rejected", { status: 400 });
  }
}
