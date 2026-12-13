import type { Tx } from "../db";
import type { Context } from "../auth";
import { demoHours, windowsSchema, withinHours } from "./calendar";
export async function validateBooking(
  tx: Tx,
  ctx: Context,
  d: {
    patientId: string;
    providerId: string;
    locationId: string;
    startsAt: string;
    duration: number;
    requireAvailability: boolean;
  },
  excludeId?: string,
) {
  await tx.$queryRaw`SELECT id FROM "Patient" WHERE id=${d.patientId} AND "practiceId"=${ctx.practiceId} FOR NO KEY UPDATE`;
  const provider = await tx.membership.findFirst({
      where: {
        practiceId: ctx.practiceId,
        userId: d.providerId,
        active: true,
        user: { active: true },
        roles: { has: "OPTOMETRIST" },
      },
    }),
    location = await tx.location.findFirst({
      where: { id: d.locationId, practiceId: ctx.practiceId },
    }),
    patient = await tx.patient.findFirst({
      where: { id: d.patientId, practiceId: ctx.practiceId },
    });
  if (!provider || !location || !patient)
    throw new Error("Choose a valid patient, provider, and location in this practice.");
  const startsAt = new Date(d.startsAt),
    endsAt = new Date(+startsAt + d.duration * 60000);
  if (d.requireAvailability) {
    if (startsAt <= new Date()) throw new Error("Choose a future appointment time.");
    const hours = await tx.scheduleHours.findUnique({
      where: {
        practiceId_providerId_locationId: {
          practiceId: ctx.practiceId,
          providerId: d.providerId,
          locationId: d.locationId,
        },
      },
    });
    if (
      !withinHours(
        startsAt,
        endsAt,
        ctx.timezone,
        hours ? windowsSchema.parse(hours.windows) : demoHours,
      )
    )
      throw new Error(
        "This time is outside the provider’s working hours. Choose an available start time.",
      );
  }
  if (
    await tx.scheduleBlock.findFirst({
      where: {
        practiceId: ctx.practiceId,
        providerId: d.providerId,
        active: true,
        startsAt: { lt: endsAt },
        endsAt: { gt: startsAt },
      },
    })
  )
    throw new Error("This time is blocked for the provider. Choose another time.");
  if (
    await tx.appointment.findFirst({
      where: {
        practiceId: ctx.practiceId,
        ...(excludeId ? { id: { not: excludeId } } : {}),
        status: { notIn: ["CANCELLED", "NO_SHOW"] },
        startsAt: { lt: endsAt },
        endsAt: { gt: startsAt },
        OR: [{ providerId: d.providerId }, { patientId: d.patientId }],
      },
    })
  )
    throw new Error("This time overlaps another appointment for the patient or provider.");
  return { patient, startsAt, endsAt };
}
