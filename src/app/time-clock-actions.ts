"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { context } from "@/lib/auth";
import { errorMessage } from "@/lib/clinical";
import { punchClock } from "@/lib/time-clock/service";
export async function timeClockAction(input: unknown) {
  if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
    return { ok: false as const, error: "Request origin could not be verified." };
  const ctx = await context({ allowTimeClockOnly: true });
  try {
    const r = await punchClock(ctx, input);
    revalidatePath("/time-clock");
    return { ok: true as const, ...r };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}
