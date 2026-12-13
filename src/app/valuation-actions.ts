"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { context } from "@/lib/auth";
import { errorMessage } from "@/lib/clinical";
import {
  adoptCostPolicy,
  saveCostBasis,
  captureValuation,
  previewValuation,
} from "@/lib/inventory/valuation-service";
async function actor() {
  if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
    throw new Error("Request origin could not be verified.");
  return context();
}
export async function valuationAction(kind: "POLICY" | "BASIS" | "CAPTURE", input: unknown) {
  try {
    if (!["POLICY", "BASIS", "CAPTURE"].includes(kind)) throw new Error("Unsupported cost action.");
    const r = await { POLICY: adoptCostPolicy, BASIS: saveCostBasis, CAPTURE: captureValuation }[
      kind
    ](await actor(), input);
    revalidatePath("/inventory/valuation");
    return { ok: true as const, ...r };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}
export async function valuationPreviewAction(input: unknown) {
  try {
    return { ok: true as const, preview: await previewValuation(await actor(), input) };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}
