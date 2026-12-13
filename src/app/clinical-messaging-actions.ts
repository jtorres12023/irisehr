"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { context } from "@/lib/auth";
import { portalContext } from "@/lib/portal/auth";
import {
  saveMessagingPolicy,
  sendPatientMessage,
  changeConversation,
} from "@/lib/clinical-messaging/service";
import { errorMessage } from "@/lib/clinical";
export async function clinicalMessagingAction(
  mode: "POLICY" | "PATIENT" | "STAFF",
  input: unknown,
) {
  if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
    return { error: "Request origin could not be verified." };
  const patient = mode === "PATIENT" ? await portalContext() : null,
    staff = mode !== "PATIENT" ? await context() : null;
  try {
    const r =
      mode === "PATIENT"
        ? await sendPatientMessage(patient!, input)
        : mode === "POLICY"
          ? await saveMessagingPolicy(staff!, input)
          : mode === "STAFF"
            ? await changeConversation(staff!, input)
            : null;
    if (!r) throw new Error("Unsupported action.");
    revalidatePath("/portal/messages");
    revalidatePath("/clinical-messages");
    revalidatePath("/settings/clinical-messaging");
    if (mode !== "POLICY") {
      const id = patient?.patientId ?? (input as { patientId: string }).patientId;
      revalidatePath(`/patients/${id}`);
      revalidatePath(`/patients/${id}/messages`);
    }
    return { id: r.id };
  } catch (e) {
    return { error: errorMessage(e) };
  }
}
