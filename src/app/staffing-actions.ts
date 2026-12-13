"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { context } from "@/lib/auth";
import { saveStaffing } from "@/lib/staffing/service";
import { savePlanning } from "@/lib/staffing/planning-service";
import { saveCapacity } from "@/lib/staffing/capacity-service";
import { errorMessage } from "@/lib/clinical";
export async function staffingAction(input: unknown) {
  try {
    if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
      throw new Error("Request origin could not be verified.");
    const r = await saveStaffing(await context(), input);
    revalidatePath("/staff");
    revalidatePath("/staff/planning");
    revalidatePath("/staff/coverage");
    revalidatePath("/");
    revalidatePath("/work");
    return { ok: true as const, id: r.id };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}

export async function planningAction(input: unknown) {
  try {
    if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
      throw new Error("Request origin could not be verified.");
    const r = await savePlanning(await context(), input);
    revalidatePath("/staff");
    revalidatePath("/staff/planning");
    revalidatePath("/staff/coverage");
    revalidatePath("/");
    revalidatePath("/work");
    return { ok: true as const, ...r };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}

export async function capacityAction(input: unknown) {
  try {
    if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
      throw new Error("Request origin could not be verified.");
    const r = await saveCapacity(await context(), input);
    for (const p of ["/staff", "/staff/coverage", "/staff/planning", "/", "/work"])
      revalidatePath(p);
    return { ok: true as const, ...r };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}
