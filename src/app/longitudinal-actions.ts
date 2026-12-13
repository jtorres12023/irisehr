"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { context } from "@/lib/auth";
import { errorMessage } from "@/lib/clinical";
import { saveLongitudinalEntry, reconcileMedications } from "@/lib/longitudinal/service";
export async function longitudinalAction(kind: "SAVE" | "RECONCILE", input: unknown) {
  if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
    return { ok: false as const, error: "Request origin could not be verified." };
  const ctx = await context();
  try {
    if (!["SAVE", "RECONCILE"].includes(kind)) throw new Error("Choose a supported chart action.");
    const r = await (kind === "SAVE" ? saveLongitudinalEntry : reconcileMedications)(ctx, input);
    revalidatePath(`/patients/${(input as { patientId: string }).patientId}`);
    revalidatePath("/work");
    revalidatePath("/work/[id]", "page");
    return { ok: true as const, ...r };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}
