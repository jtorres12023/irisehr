"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { context } from "@/lib/auth";
import { errorMessage } from "@/lib/clinical";
import {
  requestTimeCorrection,
  decideTimeCorrection,
  createTimeSheet,
  changeTimeSheet,
  previewTimeSheet,
  grantTimekeepingManager,
} from "@/lib/time-clock/review-service";
export async function timesheetAction(
  kind: "REQUEST" | "DECIDE" | "CREATE" | "CHANGE" | "GRANT",
  input: unknown,
) {
  if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
    return { ok: false as const, error: "Request origin could not be verified." };
  const ctx = await context({ allowTimeClockOnly: true });
  try {
    if (!["REQUEST", "DECIDE", "CREATE", "CHANGE", "GRANT"].includes(kind))
      throw new Error("Choose a supported timekeeping action.");
    const r = await {
      REQUEST: requestTimeCorrection,
      DECIDE: decideTimeCorrection,
      CREATE: createTimeSheet,
      CHANGE: changeTimeSheet,
      GRANT: grantTimekeepingManager,
    }[kind](ctx, input);
    revalidatePath("/timesheets");
    revalidatePath("/timekeeping");
    revalidatePath("/time-clock");
    revalidatePath("/", "layout");
    return { ok: true as const, ...r };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}
export async function timesheetPreviewAction(input: unknown) {
  if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
    return { ok: false as const, error: "Request origin could not be verified." };
  const ctx = await context({ allowTimeClockOnly: true });
  try {
    return { ok: true as const, preview: await previewTimeSheet(ctx, input) };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}
