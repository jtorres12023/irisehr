"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { context } from "@/lib/auth";
import { errorMessage } from "@/lib/clinical";
import { saveOpticalQuote, actOptical } from "@/lib/optical/service";
export async function opticalAction(
  kind: "QUOTE" | "ACTION",
  input: unknown,
): Promise<{ id?: string; error?: string }> {
  try {
    if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
      throw new Error("Request origin could not be verified.");
    const result =
      kind === "QUOTE"
        ? await saveOpticalQuote(await context(), input)
        : await actOptical(await context(), input);
    revalidatePath("/optical", "layout");
    revalidatePath("/inventory", "layout");
    revalidatePath("/billing", "layout");
    revalidatePath("/patients", "layout");
    revalidatePath("/accounting", "layout");
    return result;
  } catch (e) {
    return { error: errorMessage(e) };
  }
}
