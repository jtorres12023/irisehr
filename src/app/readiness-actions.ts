"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { context } from "@/lib/auth";
import { errorMessage } from "@/lib/clinical";
import { changeReadiness } from "@/lib/readiness/service";
export async function readinessAction(input: unknown) {
  try {
    if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
      throw new Error("Request origin could not be verified.");
    const r = await changeReadiness(await context(), input);
    revalidatePath(`/encounters/${r.encounterId}/readiness`);
    revalidatePath(`/encounters/${r.encounterId}`);
    revalidatePath("/work");
    revalidatePath("/");
    return { ok: true as const };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}
