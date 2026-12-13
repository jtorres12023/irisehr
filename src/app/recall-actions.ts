"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { context } from "@/lib/auth";
import { saveRecallEntry, recordRecallContact, bookRecallOpening } from "@/lib/recalls/service";
import { errorMessage } from "@/lib/clinical";
export async function recallAction(mode: "ENTRY" | "CONTACT" | "BOOK", input: unknown) {
  if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
    return { error: "Request origin could not be verified." };
  const ctx = await context();
  try {
    const r =
      mode === "ENTRY"
        ? await saveRecallEntry(ctx, input)
        : mode === "CONTACT"
          ? await recordRecallContact(ctx, input)
          : mode === "BOOK"
            ? await bookRecallOpening(ctx, input)
            : null;
    if (!r) throw new Error("Unsupported recall action.");
    const id = (input as { patientId: string }).patientId;
    for (const path of [
      "/recalls",
      "/recalls/openings",
      "/schedule",
      "/",
      `/patients/${id}`,
      `/patients/${id}/recalls`,
    ])
      revalidatePath(path);
    return { id: r.id };
  } catch (e) {
    return { error: errorMessage(e) };
  }
}
