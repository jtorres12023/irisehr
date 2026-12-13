"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { context, authorize } from "@/lib/auth";
import { errorMessage } from "@/lib/clinical";
import {
  simulateRemittance,
  reviewRemittance,
  postRemittance,
  reverseRemittance,
  dismissRemittance,
  remittanceWorkspace,
} from "@/lib/remittances/service";
export async function remittanceAction(operation: string, input: unknown) {
  try {
    if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
      throw new Error("Request origin could not be verified.");
    const ctx = await context();
    await authorize(ctx, "remittances");
    const handlers = {
      SIMULATE: simulateRemittance,
      REVIEW: reviewRemittance,
      POST: postRemittance,
      REVERSE: reverseRemittance,
      DISMISS: dismissRemittance,
    };
    if (!Object.hasOwn(handlers, operation)) throw new Error("Unknown remittance operation.");
    const result = await handlers[operation as keyof typeof handlers](ctx, input),
      workspace = await remittanceWorkspace(ctx, result.id);
    revalidatePath("/remittances");
    revalidatePath(`/patients/${workspace.patient.id}/billing`);
    revalidatePath("/billing");
    return { ok: true as const, id: result.id, workspace };
  } catch (error) {
    return { ok: false as const, error: errorMessage(error) };
  }
}
