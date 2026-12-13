"use server";
import { saveOvertimePolicy } from "@/lib/time-clock/overtime-service";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { context } from "@/lib/auth";
import { errorMessage } from "@/lib/clinical";
import {
  adoptPayCategories,
  savePayCategory,
  saveHoliday,
  requestPayEntry,
  decidePayEntry,
} from "@/lib/time-clock/pay-service";
export async function payTimeAction(
  kind: "SETUP" | "CATEGORY" | "HOLIDAY" | "ENTRY" | "DECIDE" | "POLICY",
  input: unknown,
) {
  if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
    return { ok: false as const, error: "Request origin could not be verified." };
  const ctx = await context({ allowTimeClockOnly: true });
  try {
    if (!["SETUP", "CATEGORY", "HOLIDAY", "ENTRY", "DECIDE", "POLICY"].includes(kind))
      throw new Error("Choose a supported pay-time action.");
    const r = await {
      POLICY: saveOvertimePolicy,
      SETUP: adoptPayCategories,
      CATEGORY: savePayCategory,
      HOLIDAY: saveHoliday,
      ENTRY: requestPayEntry,
      DECIDE: decidePayEntry,
    }[kind](ctx, input);
    for (const path of [
      "/pay-time",
      "/timekeeping/pay-time",
      "/timesheets",
      "/timekeeping",
      "/time-clock",
    ])
      revalidatePath(path);
    return { ok: true as const, ...r };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}
