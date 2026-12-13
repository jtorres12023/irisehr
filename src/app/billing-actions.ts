"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { context, authorize } from "@/lib/auth";
import { errorMessage } from "@/lib/clinical";
import * as billing from "@/lib/billing/service";
export async function billingAction(operation: string, input: unknown) {
  try {
    if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
      throw new Error("Request origin could not be verified.");
    const ctx = await context();
    await authorize(ctx, "billing");
    const handlers = {
      SERVICE: billing.saveBillingService,
      SCHEDULE: billing.createFeeSchedule,
      RATE: billing.setFeeRate,
      CREATE: billing.createInvoiceDraft,
      SAVE: billing.saveInvoiceDraft,
      REVIEW: billing.reviewInvoice,
      ISSUE: billing.issueInvoice,
      PAYMENT: billing.recordPayment,
      ALLOCATE: billing.allocateCredit,
      ADJUST: billing.adjustInvoice,
      UNALLOCATE: billing.reverseAllocation,
      REVERSE: billing.reverseEntry,
      VOID: billing.voidInvoice,
    };
    if (!Object.hasOwn(handlers, operation)) throw new Error("Unknown billing operation.");
    const result = await handlers[operation as keyof typeof handlers](ctx, input);
    revalidatePath("/billing", "layout");
    if ("patientId" in result) {
      revalidatePath(`/patients/${result.patientId}`);
      revalidatePath(`/patients/${result.patientId}/billing`);
      return {
        ok: true as const,
        id: result.id,
        entryId: "entryId" in result ? result.entryId : undefined,
        account: await billing.billingAccount(ctx, result.patientId),
        workspace: result.id ? await billing.invoiceWorkspace(ctx, result.id) : undefined,
      };
    }
    return { ok: true as const, id: result.id, catalog: await billing.billingCatalog(ctx) };
  } catch (error) {
    return { ok: false as const, error: errorMessage(error) };
  }
}
