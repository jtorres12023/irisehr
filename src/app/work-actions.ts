"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { context } from "@/lib/auth";
import { saveWorkTask } from "@/lib/work/service";
import { errorMessage } from "@/lib/clinical";
export async function workTaskAction(input: unknown) {
  try {
    if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
      throw new Error("Request origin could not be verified.");
    const result = await saveWorkTask(await context(), input);
    revalidatePath("/work");
    revalidatePath(`/work/${result.id}`);
    revalidatePath("/");
    return { ok: true as const, id: result.id };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}
