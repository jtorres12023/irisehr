"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { context } from "@/lib/auth";
import { portalContext } from "@/lib/portal/auth";
import {
  publishDocument,
  withdrawDocument,
  saveConsentForm,
  respondToConsent,
  reviewConsent,
} from "@/lib/clinical-portal/service";
import { errorMessage } from "@/lib/clinical";
export async function clinicalPortalAction(
  mode: "PUBLISH" | "WITHDRAW" | "FORM" | "RESPOND" | "REVIEW",
  input: unknown,
) {
  if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
    return { error: "Request origin could not be verified." };
  const patient = mode === "RESPOND" ? await portalContext() : null,
    staff = mode !== "RESPOND" ? await context() : null;
  try {
    let r;
    switch (mode) {
      case "PUBLISH":
        r = await publishDocument(staff!, input);
        break;
      case "WITHDRAW":
        r = await withdrawDocument(staff!, input);
        break;
      case "FORM":
        r = await saveConsentForm(staff!, input);
        break;
      case "RESPOND":
        r = await respondToConsent(patient!, input);
        break;
      case "REVIEW":
        r = await reviewConsent(staff!, input);
        break;
      default:
        throw new Error("Unsupported action.");
    }
    revalidatePath("/portal/clinical");
    revalidatePath("/settings/consent-forms");
    if (staff) {
      const id = (input as { patientId?: string }).patientId;
      if (id) {
        revalidatePath(`/patients/${id}`);
        revalidatePath(`/patients/${id}/clinical-portal`);
      }
    }
    return { id: r.id };
  } catch (e) {
    return { error: errorMessage(e) };
  }
}
