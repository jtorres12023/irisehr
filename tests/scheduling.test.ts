import { it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import type { Context } from "../src/lib/auth";
import {
  period,
  shiftDay,
  movePeriod,
  localInstant,
  availableStarts,
  windowsSchema,
  demoHours,
} from "../src/lib/scheduling/calendar";
import {
  calendarData,
  saveScheduleHours,
  blockSchedule,
  removeScheduleBlock,
  findSchedulingPatients,
  confirmAppointment,
} from "../src/lib/scheduling/service";
import { createAppointment, createPatient, appointmentStatus } from "../src/lib/services";
import { appointmentMessage, previewAdapters } from "../src/lib/scheduling/notifications";
it("navigates calendar boundaries, leap years and real practice-local times", () => {
  expect(period("2028-02-12", "month").days).toHaveLength(29);
  expect(period("2028-02-12", "year").days).toHaveLength(366);
  expect(period("2026-12-31", "week")).toMatchObject({ start: "2026-12-28", end: "2027-01-04" });
  expect(period("2026-11-29", "quarter")).toMatchObject({ start: "2026-10-01", end: "2027-01-01" });
  expect(movePeriod("2028-01-31", "month", 1)).toBe("2028-02-29");
  expect(() => period("2026-02-31", "month")).toThrow();
  expect(() => localInstant("2026-03-08T02:30", "America/Boise")).toThrow("does not exist");
  expect(() => localInstant("2026-11-01T01:30", "America/Boise")).toThrow("ambiguous");
  expect(localInstant("2026-11-30T09:00", "America/Boise").toISOString()).toBe(
    "2026-11-30T16:00:00.000Z",
  );
});
it("shows fitting start choices without crossing lunch, busy boundaries, or past time", () => {
  const windows = [
    { day: 1, start: "09:00", end: "12:00" },
    { day: 1, start: "13:00", end: "17:00" },
  ];
  const busy = [
    {
      startsAt: localInstant("2092-01-07T09:00", "America/Boise"),
      endsAt: localInstant("2092-01-07T10:00", "America/Boise"),
    },
  ];
  let monday = "2092-01-01";
  while (new Date(monday + "T12:00Z").getUTCDay() !== 1) monday = shiftDay(monday, 1);
  const blocked = [
    {
      startsAt: localInstant(monday + "T09:00", "America/Boise"),
      endsAt: localInstant(monday + "T10:00", "America/Boise"),
    },
  ];
  const slots = availableStarts(
    monday,
    "America/Boise",
    windows,
    blocked,
    45,
    new Date("2091-01-01"),
  );
  expect(slots).not.toContain(monday + "T09:45");
  expect(slots).toContain(monday + "T10:00");
  expect(slots).not.toContain(monday + "T11:30");
  expect(slots).toContain(monday + "T13:00");
  expect(slots).not.toContain(monday + "T16:30");
  expect(availableStarts(monday, "America/Boise", windows, [], 30, new Date("2093-01-01"))).toEqual(
    [],
  );
  expect(
    windowsSchema.safeParse([...windows, { day: 1, start: "11:00", end: "14:00" }]).success,
  ).toBe(false);
});
const suffix = randomUUID(),
  owner = makeClient(process.env.DIRECT_DATABASE_URL);
const ctx: Context = {
  userId: `scheduler-${suffix}`,
  name: "Synthetic Scheduler",
  email: `${suffix}@example.test`,
  practiceId: `scheduler-${suffix}`,
  practiceName: "Synthetic Schedule",
  address: "Synthetic",
  timezone: "America/Boise",
  roles: ["ADMIN", "OPTOMETRIST"],
};
const staff = { ...ctx, roles: ["FRONT_DESK"] as Context["roles"] };
let patientId: string, patientB: string, locationId: string, locationB: string;
const secondProviderId = `second-provider-${suffix}`;
let day = "2092-01-01";
while (new Date(day + "T12:00Z").getUTCDay() !== 1) day = shiftDay(day, 1);
const at = (time: string) => localInstant(`${day}T${time}`, ctx.timezone).toISOString();
const booking = (time: string, extra = {}) => ({
  patientId,
  providerId: ctx.userId,
  locationId,
  startsAt: at(time),
  duration: 30,
  reason: "Synthetic scheduling",
  requireAvailability: true,
  ...extra,
});
const calendar = (extra = {}) =>
  calendarData(ctx, {
    date: day,
    view: "day",
    providerId: ctx.userId,
    locationId,
    duration: 30,
    ...extra,
  });
beforeAll(async () => {
  await owner.user.create({
    data: { id: ctx.userId, name: ctx.name, email: ctx.email, passwordHash: "unused" },
  });
  await owner.practice.create({
    data: { id: ctx.practiceId, name: ctx.practiceName, address: "Synthetic" },
  });
  await owner.membership.create({
    data: { userId: ctx.userId, practiceId: ctx.practiceId, roles: ctx.roles },
  });
  await owner.user.create({
    data: {
      id: secondProviderId,
      name: "Second Synthetic Provider",
      email: `second-${suffix}@example.test`,
      passwordHash: "unused",
    },
  });
  await owner.membership.create({
    data: { userId: secondProviderId, practiceId: ctx.practiceId, roles: ["OPTOMETRIST"] },
  });
  locationId = (
    await owner.location.create({
      data: { practiceId: ctx.practiceId, name: "A", address: "Synthetic" },
    })
  ).id;
  locationB = (
    await owner.location.create({
      data: { practiceId: ctx.practiceId, name: "B", address: "Synthetic" },
    })
  ).id;
  const p = {
    firstName: "Synthetic",
    lastName: suffix,
    dateOfBirth: "1990-01-02",
    phone: "+1 (208) 555-0123",
    email: "synthetic@example.test",
    guardian: "",
    insurance: "",
    allergies: "Unknown",
    medications: "Unknown",
    medicalHistory: "",
    ocularHistory: "",
  };
  patientId = (await createPatient(ctx, p)).id;
  patientB = (await createPatient(ctx, { ...p, firstName: "Second" })).id;
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
it("provides demo hours, scoped patient lookup and role-safe settings", async () => {
  expect((await calendar()).demo).toBe(true);
  expect(
    (await findSchedulingPatients(staff, `Synthetic ${suffix}`)).patients.some(
      (p) => p.id === patientId,
    ),
  ).toBe(true);
  expect(
    (await findSchedulingPatients(staff, "2085550123")).patients.some((p) => p.id === patientId),
  ).toBe(true);
  expect(
    (await findSchedulingPatients({ ...staff, practiceId: "other" }, suffix)).patients,
  ).toEqual([]);
  await expect(
    calendarData({ ...ctx, roles: [] }, { date: day, providerId: ctx.userId, locationId }),
  ).rejects.toThrow();
  await expect(
    saveScheduleHours(staff, {
      providerId: ctx.userId,
      locationId,
      version: 0,
      windows: demoHours,
    }),
  ).rejects.toThrow();
  await saveScheduleHours(ctx, {
    providerId: ctx.userId,
    locationId,
    version: 0,
    windows: [
      { day: 1, start: "09:00", end: "12:00" },
      { day: 1, start: "13:00", end: "17:00" },
    ],
  });
  await expect(
    saveScheduleHours(ctx, { providerId: ctx.userId, locationId, version: 0, windows: demoHours }),
  ).rejects.toThrow("another session");
  expect((await calendar()).demo).toBe(false);
  await expect(createAppointment(ctx, booking("12:00"))).rejects.toThrow("working hours");
});
it("excludes provider leave across locations and safely removes blocks", async () => {
  await blockSchedule(staff, {
    providerId: ctx.userId,
    startsAt: day + "T09:00",
    endsAt: day + "T10:00",
    label: "Synthetic time off",
  });
  expect((await calendar()).days[0].slots).not.toContain(day + "T09:00");
  await expect(createAppointment(ctx, booking("09:00", { locationId: locationB }))).rejects.toThrow(
    "blocked",
  );
  const block = await inPractice(ctx.practiceId, (tx) =>
    tx.scheduleBlock.findFirstOrThrow({
      where: { practiceId: ctx.practiceId, providerId: ctx.userId, active: true },
    }),
  );
  await expect(removeScheduleBlock({ ...staff, practiceId: "other" }, block.id)).rejects.toThrow();
  await removeScheduleBlock(staff, block.id);
  expect((await calendar()).days[0].slots).toContain(day + "T09:00");
});
it("serializes competing bookings and hides occupied times at every provider location", async () => {
  const settled = await Promise.allSettled([
    createAppointment(ctx, booking("10:00")),
    createAppointment(ctx, booking("10:00", { patientId: patientB })),
  ]);
  expect(settled.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(settled.filter((r) => r.status === "rejected")).toHaveLength(1);
  expect((await calendar({ locationId: locationB })).days[0].slots).not.toContain(day + "T10:00");
  await createAppointment(
    ctx,
    booking("11:00", { providerId: secondProviderId, locationId: locationB }),
  );
  expect((await calendar()).days[0].slots).toContain(day + "T11:00");
  expect((await calendar({ patientId })).days[0].slots).not.toContain(day + "T11:00");
  expect(
    (
      await calendarData(
        { ...ctx, roles: ["TECHNICIAN"] },
        { date: day, view: "day", providerId: ctx.userId, locationId, duration: 30 },
      )
    ).days,
  ).toHaveLength(1);
  await expect(
    createAppointment({ ...ctx, roles: ["TECHNICIAN"] }, booking("15:00")),
  ).rejects.toThrow();
  await expect(
    blockSchedule(staff, {
      providerId: ctx.userId,
      startsAt: day + "T10:00",
      endsAt: day + "T11:00",
      label: "Conflict",
    }),
  ).rejects.toThrow("overlaps");
});
it("records notification permission and immutable previews atomically without sending, then suppresses on cancellation", async () => {
  await expect(
    createAppointment(ctx, booking("13:00", { notificationChannels: ["SMS"] })),
  ).rejects.toThrow("permission");
  const appointment = await createAppointment(
    staff,
    booking("13:00", { notificationChannels: ["SMS", "EMAIL"], notificationConsent: true }),
  );
  const notices = await inPractice(ctx.practiceId, (tx) =>
    tx.appointmentNotice.findMany({
      where: { practiceId: ctx.practiceId, appointmentId: appointment.id },
    }),
  );
  expect(notices).toHaveLength(2);
  expect(notices[0].status).toBe("NOT_CONFIGURED");
  expect(notices.find((n) => n.channel === "SMS")?.recipient).toBe("+12085550123");
  expect(notices[0].body).not.toContain("Synthetic scheduling");
  expect(notices[0].body).toBe(
    appointmentMessage(ctx.practiceName, new Date(at("13:00")), ctx.timezone),
  );
  await expect(
    owner.appointmentNotice.update({ where: { id: notices[0].id }, data: { body: "changed" } }),
  ).rejects.toThrow("immutable");
  expect(
    await inPractice("other", (tx) =>
      tx.appointmentNotice.findMany({ where: { appointmentId: appointment.id } }),
    ),
  ).toEqual([]);
  expect(
    await previewAdapters.SMS.send({
      idempotencyKey: appointment.id,
      to: "unused",
      body: "unused",
    }),
  ).toEqual({ status: "NOT_CONFIGURED" });
  await confirmAppointment(staff, appointment.id);
  expect(
    (await calendar()).appointments.find((a) => a.id === appointment.id)?.confirmedAt,
  ).not.toBeNull();
  await appointmentStatus(staff, appointment.id, "CANCELLED");
  expect(
    (
      await inPractice(ctx.practiceId, (tx) =>
        tx.appointmentNotice.findMany({ where: { appointmentId: appointment.id } }),
      )
    ).every((n) => n.status === "SUPPRESSED"),
  ).toBe(true);
  expect((await calendar()).days[0].slots).toContain(day + "T13:00");
});
it("returns a year of availability summaries with appointment details limited to the selected date", async () => {
  await createAppointment(ctx, booking("14:00"));
  const annual = await calendar({ view: "year" });
  expect(annual.days).toHaveLength(366);
  expect(annual.appointments.every((a) => a.startsAt.startsWith(day))).toBe(true);
  expect(annual.days.find((d) => d.date === day)?.appointments).toBeGreaterThan(0);
});
