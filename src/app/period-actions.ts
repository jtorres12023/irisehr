"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { context } from "@/lib/auth";
import { errorMessage } from "@/lib/clinical";
import {
  createAccountingPeriod,
  captureAccountingPeriod,
  reopenAccountingPeriod,
  previewAccountingPeriod,
} from "@/lib/accounting/period-service";
async function actor() {
  if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
    throw new Error("Request origin could not be verified.");
  return context();
}
export async function periodAction(kind: "CREATE" | "CAPTURE" | "REOPEN", input: unknown) {
  try {
    if (!["CREATE", "CAPTURE", "REOPEN"].includes(kind))
      throw new Error("Choose a supported period action.");
    const result = await {
      CREATE: createAccountingPeriod,
      CAPTURE: captureAccountingPeriod,
      REOPEN: reopenAccountingPeriod,
    }[kind](await actor(), input);
    revalidatePath("/accounting/periods");
    revalidatePath("/accounting");
    revalidatePath("/accounting/reconciliation");
    return { ok: true as const, ...result };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}
export async function periodPreviewAction(input: unknown) {
  try {
    return { ok: true as const, preview: await previewAccountingPeriod(await actor(), input) };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}
