"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { context } from "@/lib/auth";
import { generateReport } from "@/lib/reporting/service";
import { errorMessage } from "@/lib/clinical";
export async function generateReportAction(input: unknown) {
  try {
    if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
      throw new Error("Request origin could not be verified.");
    const r = await generateReport(await context(), input);
    revalidatePath("/reports");
    return { ok: true as const, ...r };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}
