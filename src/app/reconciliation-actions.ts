"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { context } from "@/lib/auth";
import { errorMessage } from "@/lib/clinical";
import {
  previewStatement,
  importStatement,
  previewStatementMatch,
  saveStatementMatch,
  unmatchStatement,
} from "@/lib/accounting/statement-service";
import {
  previewReconciliation,
  saveReconciliation,
  reviewReconciliationException,
} from "@/lib/accounting/reconciliation-service";
async function actor() {
  if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
    throw new Error("Request origin could not be verified.");
  return context();
}
export async function reconciliationAction(
  kind: "SAVE_RUN" | "IMPORT" | "MATCH" | "UNMATCH" | "REVIEW",
  input: unknown,
) {
  try {
    if (!["SAVE_RUN", "IMPORT", "MATCH", "UNMATCH", "REVIEW"].includes(kind))
      throw new Error("Choose a supported reconciliation action.");
    const ctx = await actor();
    const result = await {
      SAVE_RUN: saveReconciliation,
      IMPORT: importStatement,
      MATCH: saveStatementMatch,
      UNMATCH: unmatchStatement,
      REVIEW: reviewReconciliationException,
    }[kind](ctx, input);
    revalidatePath("/accounting/reconciliation");
    revalidatePath("/accounting");
    return { ok: true as const, ...result };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}
export async function reconciliationPreviewAction(input: unknown) {
  try {
    return { ok: true as const, preview: await previewReconciliation(await actor(), input) };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}
export async function statementPreviewAction(input: unknown) {
  try {
    return { ok: true as const, preview: await previewStatement(await actor(), input) };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}
export async function statementMatchPreviewAction(input: unknown) {
  try {
    return { ok: true as const, preview: await previewStatementMatch(await actor(), input) };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}
