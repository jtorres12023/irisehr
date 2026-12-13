"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { context } from "@/lib/auth";
import { saveInventoryReporting } from "@/lib/inventory/reporting-service";
import { saveInventory } from "@/lib/inventory/service";
import { savePurchasing } from "@/lib/inventory/purchasing-service";
import { saveStockOperation } from "@/lib/inventory/operations-service";
import { errorMessage } from "@/lib/clinical";
export async function inventoryAction(input: unknown) {
  try {
    if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
      throw new Error("Request origin could not be verified.");
    const r = await saveInventory(await context(), input);
    revalidatePath("/inventory");
    revalidatePath("/inventory/reporting");
    revalidatePath("/inventory/purchasing");
    revalidatePath(`/inventory/${r.itemId}`);
    revalidatePath(`/inventory/${r.itemId}/operations`);
    return { ok: true as const, ...r };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}

export async function purchasingAction(input: unknown) {
  try {
    if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
      throw new Error("Request origin could not be verified.");
    const r = await savePurchasing(await context(), input);
    revalidatePath("/inventory/purchasing");
    revalidatePath("/inventory");
    revalidatePath("/inventory/reporting");
    revalidatePath("/inventory/[id]", "page");
    revalidatePath("/inventory/[id]/operations", "page");
    return { ok: true as const, ...r };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}

export async function stockOperationAction(input: unknown) {
  try {
    if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
      throw new Error("Request origin could not be verified.");
    const r = await saveStockOperation(await context(), input);
    revalidatePath("/inventory");
    revalidatePath("/inventory/reporting");
    revalidatePath(`/inventory/${r.itemId}`);
    revalidatePath(`/inventory/${r.itemId}/operations`);
    revalidatePath("/inventory/purchasing");
    return { ok: true as const, ...r };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}

export async function inventoryReportingAction(input: unknown) {
  try {
    if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
      throw new Error("Request origin could not be verified.");
    const r = await saveInventoryReporting(await context(), input);
    revalidatePath("/inventory");
    revalidatePath("/inventory/reporting");
    revalidatePath("/inventory/purchasing");
    revalidatePath("/inventory/[id]", "page");
    revalidatePath("/inventory/[id]/operations", "page");
    return { ok: true as const, ...r };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}
