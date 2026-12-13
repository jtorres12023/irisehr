import { context, can } from "@/lib/auth";
import { patientActivity, categorySchema, decodeActivityCursor } from "@/lib/patient-activity";
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await context();
  if (!can(ctx, "readChart")) return Response.json({ error: "Access denied" }, { status: 403 });
  const query = new URL(request.url).searchParams;
  const category = categorySchema.safeParse(query.get("category") || "all");
  const cursor = query.get("cursor") || undefined;
  try {
    decodeActivityCursor(cursor);
  } catch {
    return Response.json({ error: "Invalid activity cursor." }, { status: 400 });
  }
  if (!category.success)
    return Response.json({ error: "Invalid activity filter." }, { status: 400 });
  try {
    return Response.json(await patientActivity(ctx, (await params).id, category.data, cursor), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    const missing = error instanceof Error && error.message === "Patient not found.";
    return Response.json(
      { error: missing ? "Patient not found." : "Activity could not be loaded." },
      { status: missing ? 404 : 500 },
    );
  }
}
