import { context, can } from "@/lib/auth";
import { calendarData, calendarQuerySchema } from "@/lib/scheduling/service";
import { errorMessage } from "@/lib/clinical";
export async function GET(request: Request) {
  const ctx = await context();
  if (!can(ctx, "readSchedule")) return Response.json({ error: "Access denied" }, { status: 403 });
  const query = calendarQuerySchema.safeParse(
    Object.fromEntries(new URL(request.url).searchParams),
  );
  if (!query.success) return Response.json({ error: "Invalid schedule filters." }, { status: 400 });
  try {
    return Response.json(await calendarData(ctx, query.data), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e) {
    return Response.json(
      { error: errorMessage(e) },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
}
