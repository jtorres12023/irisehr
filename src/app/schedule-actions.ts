"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { inPractice } from "@/lib/db";
import { context, authorize } from "@/lib/auth";
import { createAppointment, createPatient, appointmentStatus } from "@/lib/services";
import {
  blockSchedule,
  removeScheduleBlock,
  saveScheduleHours,
  confirmAppointment,
  findSchedulingPatients,
  schedulingPatient,
} from "@/lib/scheduling/service";
import { localInstant } from "@/lib/scheduling/calendar";
import { patientSchema } from "@/lib/clinical";
import { errorMessage } from "@/lib/clinical";
async function verifiedContext() {
  if ((await headers()).get("origin") !== process.env.APP_ORIGIN)
    throw new Error("Request origin could not be verified.");
  const ctx = await context();
  await authorize(ctx, "schedule");
  return ctx;
}
export async function searchSchedulingPatientsAction(query: string) {
  try {
    return { ok: true, ...(await findSchedulingPatients(await verifiedContext(), query)) };
  } catch (e) {
    return { ok: false, error: errorMessage(e), patients: [], more: false };
  }
}
export async function quickPatientAction(input: unknown) {
  try {
    const ctx = await verifiedContext();
    const data = patientSchema
      .pick({ firstName: true, lastName: true, dateOfBirth: true, phone: true, email: true })
      .extend({ duplicateChecked: z.literal(true) })
      .parse(input);
    const duplicate = await inPractice(ctx.practiceId, (tx) =>
      tx.patient.findFirst({
        where: {
          practiceId: ctx.practiceId,
          firstName: { equals: data.firstName.trim(), mode: "insensitive" },
          lastName: { equals: data.lastName.trim(), mode: "insensitive" },
          dateOfBirth: new Date(data.dateOfBirth + "T00:00:00Z"),
        },
      }),
    );
    if (duplicate)
      throw new Error(
        "A patient with this name and DOB already exists. Search and select the existing record.",
      );
    const p = await createPatient(ctx, {
      ...data,
      guardian: "",
      insurance: "",
      allergies: "Unknown — not reviewed",
      medications: "Not reviewed",
      medicalHistory: "",
      ocularHistory: "",
    });
    return { ok: true, patient: await schedulingPatient(ctx, p.id) };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}
export async function bookScheduleAction(input: unknown) {
  try {
    const ctx = await verifiedContext();
    const data = z
      .object({
        patientId: z.string(),
        providerId: z.string(),
        locationId: z.string(),
        localStartsAt: z.string(),
        duration: z.number(),
        reason: z.string(),
        notificationChannels: z.array(z.enum(["SMS", "EMAIL"])),
        notificationConsent: z.boolean(),
        confirmed: z.boolean(),
      })
      .parse(input);
    const startsAt = localInstant(data.localStartsAt, ctx.timezone);
    const appointment = await createAppointment(ctx, {
      ...data,
      startsAt: startsAt.toISOString(),
      requireAvailability: true,
    });
    revalidatePath("/schedule");
    revalidatePath("/");
    return { ok: true, id: appointment.id };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}
export async function scheduleHoursAction(input: unknown) {
  try {
    await saveScheduleHours(await verifiedContext(), input);
    revalidatePath("/schedule");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}
export async function scheduleBlockAction(input: unknown) {
  try {
    await blockSchedule(await verifiedContext(), input);
    revalidatePath("/schedule");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}
export async function removeBlockAction(id: string) {
  try {
    await removeScheduleBlock(await verifiedContext(), id);
    revalidatePath("/schedule");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}
export async function scheduleAppointmentStatusAction(id: string, status: string, version: number) {
  try {
    const ctx = await verifiedContext();
    z.number().int().positive().parse(version);
    if (status === "CONFIRMED") await confirmAppointment(ctx, id, version);
    else await appointmentStatus(ctx, id, status, version);
    revalidatePath("/schedule");
    revalidatePath("/");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}
