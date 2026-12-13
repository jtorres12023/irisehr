"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { context } from "@/lib/auth";
import { changeAppointment, changeClosure } from "@/lib/visits/service";
import { errorMessage } from "@/lib/clinical";
async function origin() {
  if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
    throw new Error("Request origin could not be verified.");
}
export async function appointmentChangeAction(input: unknown) {
  try {
    await origin();
    const r = await changeAppointment(await context(), input);
    revalidatePath("/schedule");
    revalidatePath("/");
    revalidatePath(`/appointments/${r.id}`);
    return { ok: true as const, id: r.id };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}
export async function closureAction(input: unknown) {
  try {
    await origin();
    const r = await changeClosure(await context(), input);
    revalidatePath("/work");
    revalidatePath("/");
    revalidatePath("/schedule");
    revalidatePath(`/encounters/${r.encounterId}/closure`);
    return { ok: true as const };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}
