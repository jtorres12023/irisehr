import { context, can } from "@/lib/auth";
import { patientMeasurements, measurementCsv, measurementQuery } from "@/lib/measurements/service";
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await context();
  if (!can(ctx, "readChart"))
    return Response.json({ error: "Clinical chart access is required." }, { status: 403 });
  const q = new URL(request.url).searchParams,
    format = q.get("format") || "json";
  let f;
  try {
    if (!["json", "csv"].includes(format)) throw new Error();
    f = measurementQuery(q);
    if (q.has("fingerprint") && !/^[a-f0-9]{64}$/.test(q.get("fingerprint") || ""))
      throw new Error();
  } catch {
    return Response.json(
      { error: "Invalid measurement filters or export format." },
      { status: 400 },
    );
  }
  try {
    const data = await patientMeasurements(ctx, (await params).id, format === "csv");
    if (format === "csv" && q.has("fingerprint") && q.get("fingerprint") !== data.fingerprint)
      return Response.json(
        { error: "Measurement sources changed. Refresh the trend view before exporting." },
        { status: 409, headers: { "Cache-Control": "private, no-store" } },
      );
    return format === "csv"
      ? new Response(measurementCsv(data, f), {
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": 'attachment; filename="patient-measurements.csv"',
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
          },
        })
      : Response.json(data, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    const missing = e instanceof Error && e.message === "Patient not found.";
    return Response.json(
      {
        error: missing
          ? "Patient not found."
          : "Measurement history could not be loaded; no partial result was returned.",
      },
      { status: missing ? 404 : 403, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
