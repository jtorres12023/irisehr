"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { z } from "zod";
import { fromZonedTime, formatInTimeZone } from "date-fns-tz";
import { context, login, logout, authorize, audit } from "@/lib/auth";
import { db, inPractice } from "@/lib/db";
import { errorMessage, type Result } from "@/lib/clinical";
import * as service from "@/lib/services";

async function originCheck() {
  const origin = (await headers()).get("origin");
  if (!process.env.APP_ORIGIN || origin !== process.env.APP_ORIGIN)
    throw new Error(
      "Request origin could not be verified. Open the app at its configured address.",
    );
}
const value = (form: FormData, key: string) => String(form.get(key) ?? "");
export async function loginAction(_: Result, form: FormData): Promise<Result> {
  try {
    await originCheck();
    await login(
      z.email().parse(value(form, "email")),
      z.string().min(1).max(200).parse(value(form, "password")),
    );
  } catch (error) {
    return { error: errorMessage(error) };
  }
  redirect("/");
}
export async function logoutAction() {
  await originCheck();
  await logout();
  redirect("/login");
}
export async function switchPracticeAction(form: FormData) {
  await originCheck();
  const ctx = await context({ allowTimeClockOnly: true });
  const membership = await db.membership.findFirst({
    where: { userId: ctx.userId, practiceId: value(form, "practiceId"), active: true },
  });
  if (!membership) throw new Error("Practice access denied.");
  (await cookies()).set("iris_practice", membership.practiceId, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.APP_ORIGIN?.startsWith("https://"),
    path: "/",
  });
  redirect("/");
}
export async function patientAction(_: Result, form: FormData): Promise<Result> {
  let id: string;
  try {
    await originCheck();
    const ctx = await context();
    const data = Object.fromEntries(
      [
        "firstName",
        "lastName",
        "dateOfBirth",
        "phone",
        "email",
        "guardian",
        "insurance",
        "allergies",
        "medications",
        "medicalHistory",
        "ocularHistory",
      ].map((key) => [key, value(form, key)]),
    );
    id = (await service.createPatient(ctx, data, form.get("allowDuplicate") === "on")).id;
  } catch (error) {
    return { error: errorMessage(error) };
  }
  revalidatePath("/patients");
  redirect(`/patients/${id}`);
}
export async function savePatientDetailsAction(input: {
  patientId: string;
  version: number;
  data: unknown;
  allowDuplicate?: boolean;
}): Promise<Result & { changed?: boolean }> {
  try {
    await originCheck();
    const result = await service.updatePatientDetails(
      await context(),
      input.patientId,
      input.version,
      input.data,
      input.allowDuplicate === true,
    );
    revalidatePath(`/patients/${input.patientId}`);
    revalidatePath("/patients");
    return { ok: true, ...result };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}
export async function savePatientHistoryAction(input: {
  patientId: string;
  version: number;
  section: string;
  data?: unknown;
  reviewOnly?: boolean;
}): Promise<Result> {
  try {
    await originCheck();
    const ctx = await context();
    const version = await service.updateHistory(
      ctx,
      input.patientId,
      input.version,
      input.section,
      input.data,
      input.reviewOnly === true,
    );
    revalidatePath(`/patients/${input.patientId}`);
    return { ok: true, version };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}
export async function appointmentAction(_: Result, form: FormData): Promise<Result> {
  try {
    await originCheck();
    const ctx = await context();
    const local = z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
      .parse(value(form, "localStartsAt"));
    const startsAt = fromZonedTime(local, ctx.timezone);
    if (
      !Number.isFinite(startsAt.getTime()) ||
      formatInTimeZone(startsAt, ctx.timezone, "yyyy-MM-dd'T'HH:mm") !== local
    )
      throw new Error("This local time does not exist. Choose another time.");
    await service.createAppointment(ctx, {
      patientId: value(form, "patientId"),
      providerId: value(form, "providerId"),
      locationId: value(form, "locationId"),
      startsAt: startsAt.toISOString(),
      duration: value(form, "duration"),
      reason: value(form, "reason"),
    });
    revalidatePath("/");
    revalidatePath("/schedule");
    return { ok: true };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}
export async function statusAction(_: Result, form: FormData): Promise<Result> {
  try {
    await originCheck();
    await service.appointmentStatus(
      await context(),
      value(form, "id"),
      value(form, "status"),
      z.coerce.number().int().positive().parse(form.get("version")),
    );
    revalidatePath("/");
    revalidatePath("/schedule");
    return { ok: true };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}
export async function encounterAction(_: Result, form: FormData): Promise<Result> {
  let id: string;
  try {
    await originCheck();
    id = (
      await service.startEncounter(await context(), {
        patientId: value(form, "patientId"),
        template: value(form, "template"),
        appointmentId: value(form, "appointmentId") || undefined,
      })
    ).id;
  } catch (error) {
    return { error: errorMessage(error) };
  }
  revalidatePath("/");
  redirect(`/encounters/${id}`);
}
export async function createExamQuickPhraseAction(
  input: unknown,
): Promise<{ phrase?: import("@/lib/exam-entry").QuickPhrase; error?: string }> {
  try {
    await originCheck();
    return { phrase: await service.createExamQuickPhrase(await context(), input) };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}
export async function saveAction(input: {
  id: string;
  version: number;
  findings: Record<string, string>;
  diagnosis: string;
  procedureCodes: string;
  phraseEvents?: import("@/lib/exam-entry").PhraseEvent[];
  startingPoints?: import("@/lib/refraction-workflow").StartingPointEvent[];
}): Promise<Result & { savedAt?: string; savedBy?: string }> {
  try {
    await originCheck();
    const ctx = await context();
    const version = await service.saveEncounter(
      ctx,
      input.id,
      input.version,
      input.findings,
      input.diagnosis,
      input.procedureCodes,
      input.phraseEvents,
      input.startingPoints,
    );
    const event = await inPractice(ctx.practiceId, (tx) =>
      tx.auditEvent.findFirst({
        where: {
          practiceId: ctx.practiceId,
          entityType: "Encounter",
          entityId: input.id,
          action: "ENCOUNTER_SAVED",
          detail: { path: ["version"], equals: version },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      }),
    );
    return {
      ok: true,
      version,
      savedAt: event?.createdAt.toISOString(),
      savedBy: event?.actorName,
    };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}
export async function signAction(id: string, version: number): Promise<Result> {
  try {
    await originCheck();
    await service.signEncounter(await context(), id, version);
    revalidatePath(`/encounters/${id}`);
    revalidatePath("/");
    return { ok: true };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}
export async function addendumAction(_: Result, form: FormData): Promise<Result> {
  try {
    await originCheck();
    const id = value(form, "id");
    await service.addAddendum(await context(), id, value(form, "text"));
    revalidatePath(`/encounters/${id}`);
    return { ok: true };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}
export async function prescriptionAction(_: Result, form: FormData): Promise<Result> {
  let id: string;
  try {
    await originCheck();
    const eye = (side: string) =>
      Object.fromEntries(
        ["sphere", "cylinder", "axis", "add", "brand", "baseCurve", "diameter"].map((key) => [
          key,
          value(form, `${side}.${key}`),
        ]),
      );
    id = (
      await service.issuePrescription(
        await context(),
        {
          patientId: value(form, "patientId"),
          kind: value(form, "kind"),
          expiresAt: value(form, "expiresAt"),
          medicalReason: value(form, "medicalReason"),
          parameters: { OD: eye("OD"), OS: eye("OS"), notes: value(form, "notes") },
        },
        value(form, "examSource") ? JSON.parse(value(form, "examSource")) : undefined,
      )
    ).id;
  } catch (error) {
    return { error: errorMessage(error) };
  }
  revalidatePath("/prescriptions");
  redirect(`/prescriptions/${id}`);
}
export async function membershipAction(_: Result, form: FormData): Promise<Result> {
  try {
    await originCheck();
    const ctx = await context();
    await authorize(ctx, "settings");
    const id = value(form, "membershipId");
    const membership = await db.membership.findFirst({ where: { id, practiceId: ctx.practiceId } });
    if (!membership || membership.userId === ctx.userId)
      throw new Error("You cannot change your own access here.");
    const active = value(form, "active") === "true";
    await inPractice(ctx.practiceId, async (tx) => {
      await tx.membership.update({ where: { id }, data: { active } });
      await audit(tx, ctx, active ? "ACCESS_ENABLED" : "ACCESS_REVOKED", "Membership", id);
    });
    revalidatePath("/settings");
    return { ok: true };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}

export async function correctPrescriptionAction(
  input: unknown,
): Promise<{ error?: string; replacementId?: string | null }> {
  try {
    await originCheck();
    const { correctPrescription } = await import("@/lib/prescriptions/corrections");
    const result = await correctPrescription(await context(), input);
    revalidatePath("/prescriptions");
    revalidatePath(`/prescriptions/${result.prescriptionId}`);
    revalidatePath("/work");
    revalidatePath("/encounters", "layout");
    revalidatePath("/patients", "layout");
    return { replacementId: result.replacementId };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}

export async function saveFittingAction(
  input: unknown,
): Promise<{ error?: string; episodeId?: string }> {
  try {
    await originCheck();
    const { saveFitting } = await import("@/lib/contact-lenses/service");
    const data = await saveFitting(await context(), input);
    revalidatePath("/patients", "layout");
    return { episodeId: data.episodeId };
  } catch (e) {
    return { error: errorMessage(e) };
  }
}

export async function finalizeFittingAction(
  input: unknown,
): Promise<{ error?: string; prescriptionId?: string }> {
  try {
    await originCheck();
    const { finalizeFitting } = await import("@/lib/contact-lenses/finalization");
    const result = await finalizeFitting(await context(), input);
    revalidatePath("/patients", "layout");
    revalidatePath("/prescriptions", "layout");
    revalidatePath("/work");
    return result;
  } catch (e) {
    return { error: errorMessage(e) };
  }
}
export async function recordReleaseAction(
  input: unknown,
): Promise<{ error?: string; prescriptionId?: string }> {
  try {
    await originCheck();
    const { recordPrescriptionRelease } = await import("@/lib/prescriptions/release");
    const result = await recordPrescriptionRelease(await context(), input);
    revalidatePath("/patients", "layout");
    revalidatePath("/prescriptions", "layout");
    revalidatePath("/encounters", "layout");
    revalidatePath("/work");
    return result;
  } catch (e) {
    return { error: errorMessage(e) };
  }
}
