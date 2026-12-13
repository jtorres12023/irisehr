"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { context } from "@/lib/auth";
import { errorMessage } from "@/lib/clinical";
import {
  initializeAccounting,
  saveAccountingAccount,
  saveAccountingMapping,
  previewAccounting,
  postAccounting,
} from "@/lib/accounting/service";
export async function accountingAction(
  kind: "INITIALIZE" | "ACCOUNT" | "MAPPING" | "POST",
  input: unknown,
) {
  try {
    if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
      throw new Error("Request origin could not be verified.");
    if (!["INITIALIZE", "ACCOUNT", "MAPPING", "POST"].includes(kind))
      throw new Error("Choose a supported accounting action.");
    const ctx = await context();
    const result = await {
      INITIALIZE: initializeAccounting,
      ACCOUNT: saveAccountingAccount,
      MAPPING: saveAccountingMapping,
      POST: postAccounting,
    }[kind](ctx, input);
    revalidatePath("/accounting");
    return { ok: true as const, ...result };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}
export async function accountingPreviewAction(input: unknown) {
  try {
    if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
      throw new Error("Request origin could not be verified.");
    return { ok: true as const, preview: await previewAccounting(await context(), input) };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}
