"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { context } from "@/lib/auth";
import { errorMessage } from "@/lib/clinical";
import { previewTimeReport, captureTimeExport } from "@/lib/time-clock/export-service";
import { timeReportView } from "@/lib/time-clock/export-source";
export async function timeReportPreviewAction(input: unknown) {
  if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
    return { ok: false as const, error: "Request origin could not be verified." };
  const ctx = await context({ allowTimeClockOnly: true });
  try {
    return { ok: true as const, report: timeReportView(await previewTimeReport(ctx, input)) };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}
export async function timeExportCaptureAction(input: unknown) {
  if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
    return { ok: false as const, error: "Request origin could not be verified." };
  const ctx = await context({ allowTimeClockOnly: true });
  try {
    const r = await captureTimeExport(ctx, input);
    revalidatePath("/timekeeping/reports");
    return { ok: true as const, ...r };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}
