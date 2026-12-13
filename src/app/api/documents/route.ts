import { context } from "@/lib/auth";
import { storeDocument } from "@/lib/documents";
import { errorMessage } from "@/lib/clinical";
export const runtime = "nodejs";
export async function POST(request: Request) {
  const ctx = await context();
  if (!process.env.APP_ORIGIN || request.headers.get("origin") !== process.env.APP_ORIGIN)
    return Response.json({ error: "Request origin denied." }, { status: 403 });
  const length = Number(request.headers.get("content-length"));
  if (!length || length > 11 * 1024 * 1024)
    return Response.json({ error: "Choose a file up to 10 MB." }, { status: 413 });
  try {
    const form = await request.formData(),
      file = form.get("file");
    if (!(file instanceof File)) return Response.json({ error: "Choose a file." }, { status: 400 });
    const category = String(form.get("category") || "CLINICAL");
    const scope =
      category === "INSURANCE"
        ? {
            category,
            insurancePolicyId: String(form.get("insurancePolicyId") || ""),
            insurancePurpose: String(form.get("insurancePurpose") || ""),
          }
        : { category };
    const document = await storeDocument(ctx, String(form.get("patientId") || ""), file, scope);
    return Response.json({ id: document.id, status: document.status }, { status: 201 });
  } catch (error) {
    return Response.json({ error: errorMessage(error) }, { status: 400 });
  }
}
