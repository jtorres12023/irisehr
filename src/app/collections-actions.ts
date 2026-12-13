"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { context, authorize } from "@/lib/auth";
import { errorMessage } from "@/lib/clinical";
import * as service from "@/lib/collections/service";
export async function collectionsAction(operation: string, input: unknown) {
  try {
    if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
      throw new Error("Request origin could not be verified.");
    const ctx = await context();
    await authorize(ctx, "collections");
    const { patientId } = z.object({ patientId: z.string().min(1).max(200) }).parse(input);
    let result: { id: string } | undefined;
    if (operation !== "REFRESH") {
      const handlers = {
        TASK: service.saveCollectionTask,
        CONTACT: service.recordContactAttempt,
        PREFERENCES: service.saveBillingPreferences,
        STATEMENT: service.createStatement,
        VOID: service.voidStatement,
        PREPARE: service.prepareStatementDelivery,
        SIMULATE: service.simulateStatementDelivery,
      };
      if (!Object.hasOwn(handlers, operation)) throw new Error("Unknown collections operation.");
      result = await handlers[operation as keyof typeof handlers](ctx, input);
      revalidatePath("/collections");
      revalidatePath(`/patients/${patientId}/billing`);
    }
    return {
      ok: true as const,
      id: result?.id,
      workspace: await service.checkoutWorkspace(ctx, patientId),
    };
  } catch (error) {
    return { ok: false as const, error: errorMessage(error) };
  }
}
export async function refreshStatementAction(statementId: string) {
  try {
    if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
      throw new Error("Request origin could not be verified.");
    return {
      ok: true as const,
      data: await service.statementWorkspace(await context(), statementId),
    };
  } catch (error) {
    return { ok: false as const, error: errorMessage(error) };
  }
}
