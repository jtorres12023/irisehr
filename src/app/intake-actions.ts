"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { context } from "@/lib/auth";
import { portalContext } from "@/lib/portal/auth";
import { submitIntake, reviewIntake } from "@/lib/intake/service";
import { errorMessage } from "@/lib/clinical";
export async function intakeAction(mode: "PATIENT" | "STAFF", input: unknown) {
  if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
    return { error: "Request origin could not be verified." };
  const patientCtx = mode === "PATIENT" ? await portalContext() : null;
  const staffCtx = mode === "STAFF" ? await context() : null;
  try {
    let r;
    if (mode === "PATIENT") r = await submitIntake(patientCtx!, input);
    else if (mode === "STAFF") r = await reviewIntake(staffCtx!, input);
    else throw new Error("Unsupported intake action.");
    revalidatePath("/portal/intake");
    revalidatePath("/intake");
    if (mode === "STAFF") {
      const id = (input as { patientId: string }).patientId;
      revalidatePath(`/patients/${id}`);
      revalidatePath(`/patients/${id}/intake`);
    }
    return { id: r.id };
  } catch (e) {
    return { error: errorMessage(e) };
  }
}
