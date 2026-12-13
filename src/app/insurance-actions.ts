"use server";
import { requestEligibility, reviewEligibility } from "@/lib/eligibility/service";
import { z } from "zod";
import { inPractice } from "@/lib/db";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { context, authorize } from "@/lib/auth";
import { errorMessage } from "@/lib/clinical";
import {
  insuranceWorkspace,
  saveInsurancePolicy,
  recordInsuranceStatus,
  recordInsuranceEvidence,
  saveInsuranceRequirements,
} from "@/lib/insurance/service";
export async function insuranceAction(operation: string, input: unknown, appointmentId?: string) {
  try {
    if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
      throw new Error("Request origin could not be verified.");
    const ctx = await context();
    await authorize(ctx, "insurance");
    const scope = z.object({ patientId: z.string().min(1).max(200) }).parse(input);
    if (appointmentId) {
      z.string().min(1).max(200).parse(appointmentId);
      const appointment = await inPractice(ctx.practiceId, (tx) =>
        tx.appointment.findFirst({
          where: { id: appointmentId, practiceId: ctx.practiceId, patientId: scope.patientId },
          select: { id: true },
        }),
      );
      if (!appointment) throw new Error("Appointment not found for this patient.");
    }
    let eligibilityId: string | undefined;
    if (operation === "ELIGIBILITY_REQUEST")
      eligibilityId = (await requestEligibility(ctx, input)).id;
    else if (operation === "ELIGIBILITY_REVIEW") await reviewEligibility(ctx, input);
    else if (operation === "POLICY") await saveInsurancePolicy(ctx, input);
    else if (operation === "STATUS") await recordInsuranceStatus(ctx, input);
    else if (operation === "EVIDENCE") await recordInsuranceEvidence(ctx, input);
    else if (operation === "REQUIREMENTS") await saveInsuranceRequirements(ctx, input);
    else throw new Error("Unknown insurance operation.");
    const patientId = (input as { patientId: string }).patientId;
    revalidatePath(`/patients/${patientId}`);
    revalidatePath(`/patients/${patientId}/insurance`);
    revalidatePath("/schedule");
    revalidatePath("/insurance");
    return {
      ok: true,
      eligibilityId,
      data: await insuranceWorkspace(ctx, patientId, appointmentId),
    };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}
