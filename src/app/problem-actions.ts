"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { context } from "@/lib/auth";
import { errorMessage } from "@/lib/clinical";
import { savePatientProblem, reviewPatientProblems } from "@/lib/problems/service";
export async function patientProblemAction(kind: "SAVE" | "REVIEW", input: unknown) {
  if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
    return { ok: false as const, error: "Request origin could not be verified." };
  const ctx = await context();
  try {
    if (!["SAVE", "REVIEW"].includes(kind)) throw new Error("Choose a supported problem action.");
    const r = await (kind === "SAVE" ? savePatientProblem : reviewPatientProblems)(ctx, input);
    const id = (input as { patientId: string }).patientId;
    revalidatePath(`/patients/${id}`);
    return { ok: true as const, ...r };
  } catch (e) {
    return { ok: false as const, error: errorMessage(e) };
  }
}
