import { Prisma } from "@prisma/client";
import { patientSearchWhere, type PatientSearchRow } from "../patients/search";
import { appointmentActor, lockAppointmentPatient } from "./revision";
import { policyViews, evidenceViews } from "../insurance/service";
import { insuranceReadiness, defaultRequirements } from "../insurance/contract";
import { formatInTimeZone } from "date-fns-tz";
import { z } from "zod";
import { authorize, audit, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import {
  daySchema,
  shiftDay,
  period,
  calendarViews,
  demoHours,
  windowsSchema,
  availableStarts,
  localInstant,
  type CalendarData,
  type SchedulingPatient,
} from "./calendar";
export const calendarQuerySchema = z.object({
  date: daySchema,
  view: z.enum(calendarViews).default("week"),
  providerId: z.string().min(1).max(200),
  locationId: z.string().min(1).max(200),
  duration: z.coerce.number().int().min(10).max(180).default(30),
  patientId: z.string().max(200).optional(),
  rescheduleId: z.string().min(1).max(200).optional(),
});
export async function scheduleOptions(ctx: Context) {
  await authorize(ctx, "readSchedule");
  return inPractice(ctx.practiceId, async (tx) => ({
    providers: (
      await tx.membership.findMany({
        where: {
          practiceId: ctx.practiceId,
          active: true,
          roles: { has: "OPTOMETRIST" },
          user: { active: true },
        },
        include: { user: { select: { id: true, name: true } } },
      })
    ).map((m) => m.user),
    locations: await tx.location.findMany({
      where: { practiceId: ctx.practiceId },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  }));
}
export async function findSchedulingPatients(ctx: Context, query: string) {
  await authorize(ctx, "schedule");
  const q = z.string().trim().min(2, "Enter at least two characters.").max(100).parse(query);
  return inPractice(ctx.practiceId, async (tx) => {
    const patients = await tx.$queryRaw<(PatientSearchRow & { email: string })[]>(Prisma.sql`
      SELECT id,"firstName","lastName",mrn,"dateOfBirth",phone,email FROM "Patient"
      WHERE ${patientSearchWhere(ctx.practiceId, q, true)}
      ORDER BY "lastName","firstName",id LIMIT 21
    `);
    await audit(tx, ctx, "SCHEDULING_PATIENT_SEARCHED", "Schedule", ctx.practiceId, {
      resultCount: Math.min(patients.length, 20),
    });
    return {
      patients: patients
        .slice(0, 20)
        .map((p) => ({ ...p, dateOfBirth: p.dateOfBirth.toISOString().slice(0, 10) })),
      more: patients.length > 20,
    };
  });
}
export async function schedulingPatient(
  ctx: Context,
  id: string,
): Promise<SchedulingPatient | null> {
  await authorize(ctx, "schedule");
  return inPractice(ctx.practiceId, async (tx) => {
    const p = await tx.patient.findFirst({
      where: { id, practiceId: ctx.practiceId },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        mrn: true,
        dateOfBirth: true,
        phone: true,
        email: true,
      },
    });
    return p ? { ...p, dateOfBirth: p.dateOfBirth.toISOString().slice(0, 10) } : null;
  });
}
export async function calendarData(ctx: Context, input: unknown): Promise<CalendarData> {
  await authorize(ctx, "readSchedule");
  const q = calendarQuerySchema.parse(input),
    range = period(q.date, q.view);
  const options = await scheduleOptions(ctx);
  if (
    !options.providers.some((p) => p.id === q.providerId) ||
    !options.locations.some((l) => l.id === q.locationId)
  )
    throw new Error("Choose a provider and location in this practice.");
  const start = localInstant(range.start + "T00:00", ctx.timezone),
    end = localInstant(range.end + "T00:00", ctx.timezone);
  return inPractice(ctx.practiceId, async (tx) => {
    if (
      q.patientId &&
      !(await tx.patient.findFirst({ where: { id: q.patientId, practiceId: ctx.practiceId } }))
    )
      throw new Error("Patient not found.");
    if (q.rescheduleId) {
      await authorize(ctx, "schedule");
      const source = await tx.appointment.findFirst({
        where: { id: q.rescheduleId, practiceId: ctx.practiceId, patientId: q.patientId },
        select: { id: true, patientId: true, status: true, encounter: { select: { id: true } } },
      });
      if (
        !q.patientId ||
        !source ||
        source.encounter ||
        !["SCHEDULED", "NO_SHOW", "CANCELLED"].includes(source.status)
      )
        throw new Error("Choose an unstarted appointment and its patient for rescheduling.");
    }
    const hours = await tx.scheduleHours.findUnique({
      where: {
        practiceId_providerId_locationId: {
          practiceId: ctx.practiceId,
          providerId: q.providerId,
          locationId: q.locationId,
        },
      },
    });
    const windows = hours ? windowsSchema.parse(hours.windows) : demoHours;
    const occupied = await tx.appointment.findMany({
      where: {
        practiceId: ctx.practiceId,
        status: { notIn: ["CANCELLED", "NO_SHOW"] },
        ...(q.rescheduleId ? { id: { not: q.rescheduleId } } : {}),
        startsAt: { lt: end },
        endsAt: { gt: start },
        OR: [{ providerId: q.providerId }, ...(q.patientId ? [{ patientId: q.patientId }] : [])],
      },
      select: { startsAt: true, endsAt: true, providerId: true, locationId: true },
    });
    const blocks = await tx.scheduleBlock.findMany({
      where: {
        practiceId: ctx.practiceId,
        providerId: q.providerId,
        active: true,
        startsAt: { lt: end },
        endsAt: { gt: start },
      },
      orderBy: { startsAt: "asc" },
    });
    const detailRange = q.view === "day" || q.view === "week" ? range : period(q.date, "day");
    const appointments = await tx.appointment.findMany({
      where: {
        practiceId: ctx.practiceId,
        providerId: q.providerId,
        locationId: q.locationId,
        startsAt: {
          gte: localInstant(detailRange.start + "T00:00", ctx.timezone),
          lt: localInstant(detailRange.end + "T00:00", ctx.timezone),
        },
      },
      include: {
        patient: {
          select: {
            firstName: true,
            lastName: true,
            insuranceStatus: true,
            demographicsVersion: true,
            insurancePolicies: true,
            insuranceEvidence: true,
          },
        },
        encounter: { select: { id: true } },
        notices: { select: { channel: true, status: true } },
      },
      orderBy: { startsAt: "asc" },
    });
    const now = new Date();
    const days = range.days.map((day) => {
      const dayStart = localInstant(day + "T00:00", ctx.timezone),
        dayEnd = localInstant(shiftDay(day, 1) + "T00:00", ctx.timezone);
      const busy = [...occupied, ...blocks].filter(
        (b) => b.startsAt < dayEnd && b.endsAt > dayStart,
      );
      return {
        date: day,
        appointments: occupied.filter(
          (a) =>
            a.providerId === q.providerId &&
            a.locationId === q.locationId &&
            a.startsAt >= dayStart &&
            a.startsAt < dayEnd,
        ).length,
        slots: availableStarts(day, ctx.timezone, windows, busy, q.duration, now),
        blocked: !windows.some((w) => w.day === new Date(day + "T12:00Z").getUTCDay()),
      };
    });
    await audit(tx, ctx, "SCHEDULE_VIEWED", "Schedule", ctx.practiceId, { view: q.view });
    return {
      days,
      appointments: appointments.map((a) => ({
        id: a.id,
        version: a.version,
        patientId: a.patientId,
        patientName: `${a.patient.firstName} ${a.patient.lastName}`,
        startsAt: a.startsAt.toISOString(),
        endsAt: a.endsAt.toISOString(),
        reason: a.reason,
        status: a.status,
        confirmedAt: a.confirmedAt?.toISOString() || null,
        encounterId: a.encounter?.id || null,
        notices: a.notices,
        insurance: insuranceReadiness(
          a.patient,
          policyViews(a.patient.insurancePolicies),
          evidenceViews(a.patient.insuranceEvidence),
          formatInTimeZone(a.startsAt, ctx.timezone, "yyyy-MM-dd"),
          { ...defaultRequirements, ...(a.insuranceRequirements as object) },
          { providerId: a.providerId, locationId: a.locationId },
        ),
      })),
      blocks: blocks.map((b) => ({
        id: b.id,
        startsAt: b.startsAt.toISOString(),
        endsAt: b.endsAt.toISOString(),
        label: b.label,
      })),
      demo: !hours,
      windows,
      hoursVersion: hours?.version || 0,
    };
  });
}
export async function saveScheduleHours(ctx: Context, input: unknown) {
  await authorize(ctx, "settings");
  const data = z
    .object({
      providerId: z.string(),
      locationId: z.string(),
      version: z.number().int().nonnegative(),
      windows: windowsSchema,
    })
    .parse(input);
  const options = await scheduleOptions(ctx);
  if (
    !options.providers.some((p) => p.id === data.providerId) ||
    !options.locations.some((l) => l.id === data.locationId)
  )
    throw new Error("Choose a valid provider and location.");
  await inPractice(ctx.practiceId, async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":schedule"}))`;
    const where = {
      practiceId: ctx.practiceId,
      providerId: data.providerId,
      locationId: data.locationId,
    };
    const old = await tx.scheduleHours.findUnique({
      where: { practiceId_providerId_locationId: where },
    });
    if ((old?.version || 0) !== data.version)
      throw new Error("Working hours changed in another session. Reload before editing.");
    await tx.scheduleHours.upsert({
      where: { practiceId_providerId_locationId: where },
      create: { ...where, windows: data.windows },
      update: { windows: data.windows, version: { increment: 1 } },
    });
    await audit(tx, ctx, "SCHEDULE_HOURS_UPDATED", "Schedule", data.providerId, {
      locationId: data.locationId,
      before: JSON.stringify(old?.windows || demoHours),
      after: JSON.stringify(data.windows),
    });
  });
}
export async function blockSchedule(ctx: Context, input: unknown) {
  await authorize(ctx, "schedule");
  const data = z
    .object({
      providerId: z.string(),
      startsAt: z.string(),
      endsAt: z.string(),
      label: z.string().trim().min(1).max(100),
    })
    .parse(input);
  const start = localInstant(data.startsAt, ctx.timezone),
    end = localInstant(data.endsAt, ctx.timezone);
  if (end <= start || +end - +start > 366 * 86400000)
    throw new Error("Choose a valid block of up to one year.");
  await inPractice(ctx.practiceId, async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":schedule"}))`;
    if (
      !(await tx.membership.findFirst({
        where: {
          practiceId: ctx.practiceId,
          userId: data.providerId,
          active: true,
          roles: { has: "OPTOMETRIST" },
        },
      }))
    )
      throw new Error("Provider not found.");
    if (
      await tx.appointment.findFirst({
        where: {
          practiceId: ctx.practiceId,
          providerId: data.providerId,
          status: { notIn: ["CANCELLED", "NO_SHOW"] },
          startsAt: { lt: end },
          endsAt: { gt: start },
        },
      })
    )
      throw new Error("This block overlaps an appointment. Resolve that booking first.");
    const block = await tx.scheduleBlock.create({
      data: {
        practiceId: ctx.practiceId,
        providerId: data.providerId,
        startsAt: start,
        endsAt: end,
        label: data.label,
      },
    });
    await audit(tx, ctx, "SCHEDULE_BLOCK_CREATED", "ScheduleBlock", block.id, {
      providerId: data.providerId,
    });
  });
}
export async function removeScheduleBlock(ctx: Context, id: string) {
  await authorize(ctx, "schedule");
  await inPractice(ctx.practiceId, async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":schedule"}))`;
    const changed = await tx.scheduleBlock.updateMany({
      where: { id, practiceId: ctx.practiceId, active: true },
      data: { active: false },
    });
    if (changed.count !== 1) throw new Error("Block not found.");
    await audit(tx, ctx, "SCHEDULE_BLOCK_REMOVED", "ScheduleBlock", id);
  });
}
export async function confirmAppointment(ctx: Context, id: string, expectedVersion?: number) {
  return inPractice(ctx.practiceId, (tx) => confirmAppointmentTx(tx, ctx, id, expectedVersion));
}
export async function confirmAppointmentTx(
  tx: Tx,
  ctx: Context,
  id: string,
  expectedVersion?: number,
) {
  await authorize(ctx, "schedule");
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":schedule"}))`;
  await lockAppointmentPatient(tx, ctx, id);
  await appointmentActor(tx, ctx, "CONFIRMED", "Patient confirmation recorded by staff");
  const changed = await tx.appointment.updateMany({
    where: {
      id,
      practiceId: ctx.practiceId,
      status: "SCHEDULED",
      confirmedAt: null,
      ...(expectedVersion !== undefined ? { version: expectedVersion } : {}),
    },
    data: { confirmedAt: new Date() },
  });
  if (changed.count !== 1)
    throw new Error("This appointment is already confirmed or no longer scheduled.");
  await audit(tx, ctx, "APPOINTMENT_CONFIRMED", "Appointment", id);
}
