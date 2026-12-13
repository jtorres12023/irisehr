import { context } from "@/lib/auth";
import { reportCsv } from "@/lib/reporting/service";
import { ReportAccessError, ReportNotFoundError } from "@/lib/reporting/contract";
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await context();
  try {
    const csv = await reportCsv(
      ctx,
      (await params).id,
      new URL(request.url).searchParams.get("kind") || "summary",
    );
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="iris-report.csv"',
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    return new Response(
      e instanceof ReportAccessError ? "Report access denied." : "Report export unavailable.",
      {
        status: e instanceof ReportAccessError ? 403 : e instanceof ReportNotFoundError ? 404 : 400,
        headers: { "Cache-Control": "private, no-store" },
      },
    );
  }
}
