"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { context, authorize } from "@/lib/auth";
import { errorMessage } from "@/lib/clinical";
import {
  createClaim,
  saveClaim,
  reviewClaim,
  queueClaim,
  processClaimSubmission,
  closeClaimSimulation,
  claimWorkspace,
} from "@/lib/claims/service";
export async function claimAction(operation: string, input: unknown) {
  try {
    if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
      throw new Error("Request origin could not be verified.");
    const ctx = await context();
    await authorize(ctx, "claims");
    const handlers = {
      CREATE: createClaim,
      SAVE: saveClaim,
      REVIEW: reviewClaim,
      QUEUE: queueClaim,
      PROCESS: processClaimSubmission,
      CLOSE: closeClaimSimulation,
    };
    if (!Object.hasOwn(handlers, operation)) throw new Error("Unknown claim operation.");
    const result = await handlers[operation as keyof typeof handlers](ctx, input),
      workspace = await claimWorkspace(ctx, result.id);
    revalidatePath("/claims");
    revalidatePath("/billing");
    revalidatePath(`/patients/${workspace.patient.id}/billing`);
    return { ok: true as const, id: result.id, workspace };
  } catch (error) {
    return { ok: false as const, error: errorMessage(error) };
  }
}
