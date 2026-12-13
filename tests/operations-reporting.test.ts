import { beforeAll, afterAll, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { parse } from "csv-parse/sync";
import { makeClient } from "../src/lib/client";
import { db } from "../src/lib/db";
import type { Context } from "../src/lib/auth";
import {
  generateReport,
  reportCsv,
  reportingWorkspace,
  definitionFingerprint,
  visibleDefinitions,
  type ReportSnapshot,
} from "../src/lib/reporting/service";
import { union, subtract } from "../src/lib/reporting/operations";
import { clinicWindow } from "../src/lib/reporting/contract";
import { localInstant, shiftDay } from "../src/lib/scheduling/calendar";
import { todayKey } from "../src/lib/format";
import { saveInventory } from "../src/lib/inventory/service";
import { savePurchasing, purchasingWorkspace } from "../src/lib/inventory/purchasing-service";
const owner = makeClient(process.env.DIRECT_DATABASE_URL),
  tag = randomUUID();
const roles = {
  doctor: ["ADMIN", "OPTOMETRIST"],
  front: ["FRONT_DESK"],
  tech: ["TECHNICIAN"],
  admin: ["ADMIN"],
} as const;
beforeAll(async () => {
  for (const k of Object.keys(roles))
    await owner.user.create({
      data: {
        id: `ops-${k}-${tag}`,
        name: "Synthetic operator",
        email: `ops-${k}-${tag}@example.test`,
        passwordHash: "unused",
      },
    });
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
async function fixture(day = "2026-06-15") {
  const practice = await owner.practice.create({
    data: {
      id: "ops-report-" + randomUUID(),
      name: "Synthetic operations",
      address: "Synthetic",
      timezone: "America/Boise",
    },
  });
  const contexts = {} as Record<keyof typeof roles, Context>;
  for (const [k, r] of Object.entries(roles)) {
    const userId = `ops-${k}-${tag}`;
    await owner.membership.create({ data: { practiceId: practice.id, userId, roles: [...r] } });
    contexts[k as keyof typeof roles] = {
      userId,
      practiceId: practice.id,
      practiceName: practice.name,
      name: "Synthetic operator",
      email: userId + "@example.test",
      address: practice.address,
      timezone: practice.timezone,
      roles: [...r],
    };
  }
  const location = await owner.location.create({
      data: { practiceId: practice.id, name: "Main", address: "Synthetic" },
    }),
    annex = await owner.location.create({
      data: { practiceId: practice.id, name: "Annex", address: "Synthetic" },
    });
  const patient = await owner.patient.create({
    data: {
      practiceId: practice.id,
      mrn: randomUUID(),
      firstName: "Private",
      lastName: "Patient surname",
      dateOfBirth: new Date("1990-01-01"),
    },
  });
  return {
    ...contexts,
    location,
    annex,
    patient,
    day,
    window: clinicWindow(day, day, practice.timezone),
  };
}
type F = Awaited<ReturnType<typeof fixture>>;
const at = (f: F, time: string) => localInstant(f.day + "T" + time, f.doctor.timezone);
async function run(f: F, metrics: string[], extra = {}, ctx = f.doctor) {
  const r = await generateReport(ctx, {
    operationKey: randomUUID(),
    title: "Synthetic operations report",
    from: f.day,
    through: f.day,
    location: "",
    provider: "",
    reviewed: true,
    reviewedTimezone: ctx.timezone,
    registryFingerprint: definitionFingerprint(ctx),
    metrics,
    ...extra,
  });
  const snapshot = (await owner.reportRun.findUniqueOrThrow({ where: { id: r.id } }))
    .snapshot as unknown as ReportSnapshot;
  return {
    ...r,
    snapshot,
    results: Object.fromEntries(snapshot.results.map((r) => [r.definition.id, r])),
  };
}
async function hours(
  f: F,
  locationId = f.location.id,
  windows = [{ day: new Date(f.day + "T12:00Z").getUTCDay(), start: "09:00", end: "17:00" }],
) {
  return owner.scheduleHours.create({
    data: { practiceId: f.doctor.practiceId, providerId: f.doctor.userId, locationId, windows },
  });
}
async function appointment(
  f: F,
  start = "09:00",
  end = "10:00",
  status: "SCHEDULED" | "NO_SHOW" | "CANCELLED" = "SCHEDULED",
  locationId = f.location.id,
) {
  return owner.appointment.create({
    data: {
      practiceId: f.doctor.practiceId,
      patientId: f.patient.id,
      providerId: f.doctor.userId,
      locationId,
      startsAt: at(f, start),
      endsAt: at(f, end),
      status,
      reason: "Private appointment reason",
    },
  });
}
const scheduleKeys = [
  "schedule.bookable_minutes",
  "schedule.reserved_minutes",
  "schedule.utilization",
  "schedule.no_shows",
];
it("unions touching/overlapping intervals and subtracts blocked spans without mutating inputs", () => {
  const source: [number, number][] = [
    [10, 20],
    [0, 15],
    [30, 40],
    [40, 40],
  ];
  expect(union(source)).toEqual([
    [0, 20],
    [30, 40],
  ]);
  expect(
    subtract(source, [
      [5, 12],
      [10, 16],
      [35, 50],
    ]),
  ).toEqual([
    [0, 5],
    [16, 20],
    [30, 35],
  ]);
  expect(source[0]).toEqual([10, 20]);
});
it("reconciles utilization with time-off, overlapping bookings, cancellations and outside-hours time", async () => {
  const f = await fixture();
  await hours(f);
  await owner.scheduleBlock.create({
    data: {
      practiceId: f.doctor.practiceId,
      providerId: f.doctor.userId,
      startsAt: at(f, "12:00"),
      endsAt: at(f, "13:00"),
      label: "Private time-off label",
    },
  });
  await appointment(f, "08:00", "10:00");
  await appointment(f, "09:30", "11:00");
  await appointment(f, "12:00", "13:00");
  await appointment(f, "14:00", "15:00", "CANCELLED");
  await appointment(f, "15:00", "16:00", "NO_SHOW");
  const r = await run(f, scheduleKeys);
  expect(r.results["schedule.bookable_minutes"].value).toBe(420);
  expect(r.results["schedule.reserved_minutes"].value).toBe(120);
  expect(r.results["schedule.utilization"].value).toBe(2857);
  expect(r.results["schedule.utilization"].ratio).toEqual({ numerator: 120, denominator: 420 });
  expect(r.results["schedule.utilization"].breakdown?.[0].value).toBe(120);
  expect(r.results["schedule.no_shows"].value).toBe(1);
  expect(JSON.stringify(r.snapshot)).not.toMatch(
    /Private appointment reason|Private time-off label|Patient surname/,
  );
  for (const key of scheduleKeys.slice(0, 2))
    expect(r.results[key].rows.reduce((n, s) => n + s.contribution, 0)).toBe(r.results[key].value);
});
it("deduplicates provider capacity across locations while preserving location scope", async () => {
  const f = await fixture();
  await hours(f);
  await hours(f, f.annex.id);
  await appointment(f);
  await appointment(f, "09:30", "10:30", "SCHEDULED", f.annex.id);
  const all = await run(f, scheduleKeys);
  expect(all.results["schedule.bookable_minutes"].value).toBe(480);
  expect(all.results["schedule.reserved_minutes"].value).toBe(90);
  const scoped = await run(f, scheduleKeys, { location: f.annex.id, provider: f.doctor.userId });
  expect(scoped.results["schedule.reserved_minutes"].value).toBe(60);
  expect(scoped.results["schedule.bookable_minutes"].value).toBe(480);
});
it("preserves unknown capacity without demo defaults and distinguishes explicit closed hours from a missing denominator", async () => {
  const f = await fixture();
  await appointment(f);
  let r = await run(f, scheduleKeys);
  expect(r.results["schedule.bookable_minutes"].value).toBeNull();
  expect(r.results["schedule.utilization"].unavailableReason).toContain("no explicit hours");
  const h = await hours(f, f.location.id, []);
  r = await run(f, scheduleKeys);
  expect(r.results["schedule.bookable_minutes"].value).toBe(0);
  expect(r.results["schedule.reserved_minutes"].value).toBe(0);
  expect(r.results["schedule.utilization"].value).toBeNull();
  expect(r.results["schedule.utilization"].ratio?.denominator).toBe(0);
  await owner.scheduleHours.update({
    where: { id: h.id },
    data: { windows: [{ day: 1, start: "09:00", end: "17:00" }] },
  });
  expect((await run(f, ["schedule.utilization"])).results["schedule.utilization"].value).toBe(1250);
});
it("returns unavailable for ambiguous DST working-hour boundaries and counts overnight bookable time with elapsed minutes", async () => {
  const f = await fixture("2026-11-01");
  await hours(f, f.location.id, [{ day: 0, start: "01:30", end: "03:00" }]);
  expect(
    (await run(f, ["schedule.bookable_minutes"])).results["schedule.bookable_minutes"].value,
  ).toBeNull();
  const spring = await fixture("2026-03-08");
  await hours(spring, spring.location.id, [{ day: 0, start: "00:00", end: "04:00" }]);
  expect(
    (await run(spring, ["schedule.bookable_minutes"])).results["schedule.bookable_minutes"].value,
  ).toBe(180);
});
it("counts no-show start boundaries independently of unavailable schedule configuration", async () => {
  const f = await fixture();
  await appointment(f, "00:00", "00:30", "NO_SHOW");
  await owner.appointment.create({
    data: {
      practiceId: f.doctor.practiceId,
      patientId: f.patient.id,
      providerId: f.doctor.userId,
      locationId: f.location.id,
      startsAt: new Date(f.window.endExclusive),
      endsAt: new Date(+new Date(f.window.endExclusive) + 1800000),
      status: "NO_SHOW",
      reason: "Synthetic",
    },
  });
  expect((await run(f, ["schedule.no_shows"])).results["schedule.no_shows"].value).toBe(1);
});
const key = () => ({ operationKey: randomUUID(), reason: "Synthetic report fixture" });
async function stock(f: F, unit = "frame", opening: string | null = "10") {
  const i = await saveInventory(f.doctor, {
    kind: "ITEM",
    version: 0,
    item: {
      sku: "OPS-" + randomUUID(),
      name: "Synthetic item",
      category: "FRAMES",
      stockUnit: unit,
      manufacturer: "",
      model: "",
      variant: "",
      notes: "Private catalog note",
      active: true,
    },
    ...key(),
  });
  const s = await saveInventory(f.doctor, {
    kind: "LOCATION",
    itemId: i.itemId,
    itemVersion: 1,
    locationId: f.location.id,
    ...key(),
  });
  if (opening !== null)
    await saveInventory(f.doctor, {
      kind: "OPENING",
      itemId: i.itemId,
      itemVersion: 1,
      stockId: s.id,
      stockVersion: 1,
      quantity: opening,
      effectiveOn: "2020-01-01",
      reviewed: true,
      ...key(),
    });
  return { itemId: i.itemId, stockId: s.id };
}
it("reconciles recorded stock quantities by item/unit with explicit zero and unknown openings", async () => {
  const f = await fixture(todayKey("America/Boise"));
  await stock(f, "frame", "10");
  await stock(f, "box", "0");
  await stock(f, "bottle", null);
  const r = await run(f, ["inventory.known_positions", "inventory.unknown_openings"], {}, f.front);
  expect(r.results["inventory.known_positions"].value).toBe(2);
  expect(r.results["inventory.unknown_openings"].value).toBe(1);
  const rows = r.results["inventory.known_positions"].rows;
  expect(rows.map((s) => [s.quantity, s.stockUnit]).sort()).toEqual([
    [0, "box"],
    [10, "frame"],
  ]);
  expect(rows.every((s) => s.openingQuantity === null && s.quantity === s.changeQuantity)).toBe(
    true,
  );
  expect(r.results["inventory.unknown_openings"].rows[0].quantity).toBeNull();
  expect(JSON.stringify(r.snapshot)).not.toMatch(/unitCostMinor|Private catalog note/);
  const before = await run(f, ["inventory.known_positions"], {
    from: shiftDay(f.day, -1),
    through: shiftDay(f.day, -1),
  });
  expect(before.results["inventory.known_positions"].value).toBe(0);
});
async function purchasing(f: F) {
  const s = await stock(f, "frame", "0");
  const supplier = await savePurchasing(f.doctor, {
    kind: "SUPPLIER",
    version: 0,
    code: "SUP-" + randomUUID(),
    name: "Synthetic supplier",
    contact: "",
    email: "",
    phone: "",
    address: "",
    notes: "Private supplier terms",
    active: true,
    ...key(),
  });
  const order = await savePurchasing(f.doctor, {
    kind: "ORDER",
    version: 0,
    reference: "OPS-PO-" + randomUUID(),
    supplierId: supplier.id,
    locationId: f.location.id,
    lines: [{ key: randomUUID(), stockId: s.stockId, quantity: "10", unitCost: "12.34" }],
    ...key(),
  });
  let w = await purchasingWorkspace(f.doctor, { order: order.id });
  await savePurchasing(f.doctor, {
    kind: "ORDER_STATE",
    orderId: order.id,
    version: w.selected!.version,
    action: "ISSUE",
    sourceFingerprint: w.selected!.sourceFingerprint,
    reviewed: true,
    remainderAcknowledged: true,
    ...key(),
  });
  w = await purchasingWorkspace(f.doctor, { order: order.id });
  await savePurchasing(f.doctor, {
    kind: "RECEIVE",
    orderId: order.id,
    version: w.selected!.version,
    sourceFingerprint: w.selected!.sourceFingerprint,
    reference: "OPS-R-" + randomUUID(),
    receivedOn: f.day,
    costChangesAcknowledged: false,
    lines: [{ orderLineId: w.selected!.lines[0].id, quantity: "3", unitCost: "12.34" }],
    reviewed: true,
    ...key(),
  });
  return { ...s, orderId: order.id };
}
it("reports exact gross receipt costs separately from current outstanding purchase quantities", async () => {
  const f = await fixture(todayKey("America/Boise"));
  const p = await purchasing(f);
  const r = await run(f, ["purchasing.receipt_cost", "purchasing.open_lines"]);
  expect(r.results["purchasing.receipt_cost"].value).toBe(3702);
  expect(r.results["purchasing.receipt_cost"].rows[0].quantity).toBe(3);
  expect(r.results["purchasing.open_lines"].value).toBe(1);
  expect(r.results["purchasing.open_lines"].rows[0].quantity).toBe(7);
  expect(r.results["purchasing.open_lines"].definition.basis).toBe("current");
  const old = await run(f, ["purchasing.receipt_cost", "purchasing.open_lines"], {
    from: "2020-01-01",
    through: "2020-01-01",
  });
  expect(old.results["purchasing.receipt_cost"].value).toBe(0);
  expect(old.results["purchasing.open_lines"].rows[0].quantity).toBe(7);
  expect(r.results["purchasing.receipt_cost"].rows[0].href).toContain(p.orderId);
  expect(JSON.stringify(r.snapshot)).not.toContain("Private supplier terms");
});
async function staff(f: F) {
  const duty = await owner.staffFunction.create({
    data: { practiceId: f.doctor.practiceId, name: "Reception", actorName: "Synthetic" },
  });
  const person = await owner.staffProfile.create({
    data: {
      practiceId: f.doctor.practiceId,
      displayName: "Synthetic staff",
      functionIds: [duty.id],
      locationIds: [f.location.id],
      actorName: "Synthetic",
    },
  });
  return { duty, person };
}
async function assignment(
  f: F,
  s: Awaited<ReturnType<typeof staff>>,
  start = "09:00",
  end = "17:00",
) {
  return owner.coverageAssignment.create({
    data: {
      practiceId: f.doctor.practiceId,
      staffId: s.person.id,
      functionId: s.duty.id,
      locationId: f.location.id,
      startsAt: at(f, start),
      endsAt: at(f, end),
      actorName: "Synthetic",
    },
  });
}
async function target(f: F, s: Awaited<ReturnType<typeof staff>>, minimum = 2) {
  return owner.coverageTarget.create({
    data: {
      practiceId: f.doctor.practiceId,
      functionId: s.duty.id,
      locationId: f.location.id,
      weekday: (new Date(f.day + "T12:00Z").getUTCDay() + 6) % 7,
      startTime: "09:00",
      endTime: "17:00",
      minimum,
      actorName: "Synthetic",
    },
  });
}
it("reuses coverage target analysis and preserves missing-person minutes separately from planned duty time", async () => {
  const f = await fixture(),
    s = await staff(f);
  await assignment(f, s);
  await target(f, s, 2);
  const r = await run(f, ["workforce.scheduled_minutes", "workforce.gap_minutes"]);
  expect(r.results["workforce.scheduled_minutes"].value).toBe(480);
  expect(r.results["workforce.gap_minutes"].value).toBe(480);
  expect(r.results["workforce.scheduled_minutes"].rows[0].label).toBe(
    "Synthetic staff · Reception",
  );
  expect(r.results["workforce.scheduled_minutes"].rows[0].href).toContain(
    `/staff?date=${f.day}&location=`,
  );
  expect(r.results["workforce.gap_minutes"].rows[0].href).toContain(
    `/staff/coverage?date=${f.day}&location=`,
  );
  expect(r.results["workforce.gap_minutes"].rows[0].provenance).toContain("minimum 2; available 1");
});
it("returns valid zero for covered targets, unknown without targets, and binds configuration changes even with no deficit rows", async () => {
  const f = await fixture(),
    s = await staff(f);
  await assignment(f, s);
  expect(
    (await run(f, ["workforce.gap_minutes"])).results["workforce.gap_minutes"].value,
  ).toBeNull();
  const t = await target(f, s, 1);
  const a = await run(f, ["workforce.gap_minutes"]);
  expect(a.results["workforce.gap_minutes"].value).toBe(0);
  expect(a.results["workforce.gap_minutes"].rows).toHaveLength(0);
  await owner.coverageTarget.update({
    where: { id: t.id },
    data: { endTime: "16:00", version: 2 },
  });
  const b = await run(f, ["workforce.gap_minutes"]);
  expect(b.results["workforce.gap_minutes"].value).toBe(0);
  expect(b.results["workforce.gap_minutes"].fingerprint).not.toBe(
    a.results["workforce.gap_minutes"].fingerprint,
  );
  await owner.staffFunction.update({
    where: { id: s.duty.id },
    data: { active: false, version: 2 },
  });
  expect(
    (await run(f, ["workforce.gap_minutes"])).results["workforce.gap_minutes"].value,
  ).toBeNull();
});
it("clips overnight planned coverage at clinic boundaries, excludes cancelled shifts and rejects overlapping staff assignments", async () => {
  const f = await fixture(),
    s = await staff(f);
  await owner.coverageAssignment.create({
    data: {
      practiceId: f.doctor.practiceId,
      staffId: s.person.id,
      functionId: s.duty.id,
      locationId: f.location.id,
      startsAt: localInstant(shiftDay(f.day, -1) + "T22:00", f.doctor.timezone),
      endsAt: at(f, "02:00"),
      actorName: "Synthetic",
    },
  });
  const a = await assignment(f, s, "09:00", "10:00");
  await owner.coverageAssignment.update({
    where: { id: a.id },
    data: { cancelled: true, version: 2 },
  });
  expect(
    (await run(f, ["workforce.scheduled_minutes"])).results["workforce.scheduled_minutes"].value,
  ).toBe(120);
  await assignment(f, s, "01:00", "03:00");
  await expect(run(f, ["workforce.scheduled_minutes"])).rejects.toThrow(
    "Overlapping staff assignments",
  );
});
it("limits coverage analysis to 31 days without saving partial snapshots", async () => {
  const f = await fixture();
  await expect(
    run(f, ["schedule.no_shows", "workforce.gap_minutes"], { through: "2026-07-16" }),
  ).rejects.toThrow("31 clinic days");
  expect(await owner.reportRun.count({ where: { practiceId: f.doctor.practiceId } })).toBe(0);
});
it("ages current active tasks by clinic calendar days, keeps historical dates explicit and omits clinical text", async () => {
  const f = await fixture(),
    day = todayKey(f.doctor.timezone);
  for (const [visibility, days, status] of [
    ["OPERATIONS", 7, "OPEN"],
    ["OPERATIONS", 8, "IN_PROGRESS"],
    ["OPERATIONS", 31, "OPEN"],
    ["OPERATIONS", 90, "COMPLETED"],
    ["CLINICAL", 40, "OPEN"],
  ] as const)
    await owner.workTask.create({
      data: {
        practiceId: f.doctor.practiceId,
        patientId: f.patient.id,
        visibility,
        title: "Private task title",
        note: "Private clinical task note",
        status,
        dueOn: shiftDay(day, -1),
        createdAt: localInstant(shiftDay(day, -days) + "T23:59", f.doctor.timezone),
        actorId: f.doctor.userId,
        actorName: f.doctor.name,
      },
    });
  const r = await run(f, ["tasks.operations.aging", "tasks.clinical.aging"]);
  expect(r.results["tasks.operations.aging"].value).toBe(3);
  expect(r.results["tasks.operations.aging"].breakdown?.map((b) => b.value)).toEqual([
    1, 1, 1, 3, 3,
  ]);
  expect(r.results["tasks.clinical.aging"].value).toBe(1);
  expect(r.results["tasks.operations.aging"].definition.basis).toBe("current");
  expect(JSON.stringify(r.snapshot)).not.toMatch(
    /Private task title|Private clinical task note|Patient surname/,
  );
});
it("reconstructs unsigned-at-cutoff chart ages using signing boundaries rather than current chart status", async () => {
  const f = await fixture();
  const a = await appointment(f);
  for (const [days, signedAt] of [
    [7, null],
    [8, new Date(f.window.endExclusive)],
    [31, new Date(+new Date(f.window.endExclusive) - 1)],
  ] as const)
    await owner.encounter.create({
      data: {
        practiceId: f.doctor.practiceId,
        patientId: f.patient.id,
        appointmentId: signedAt === null ? a.id : null,
        providerId: f.doctor.userId,
        template: "COMPREHENSIVE",
        status: signedAt ? "SIGNED" : "DRAFT",
        signedAt,
        createdAt: localInstant(shiftDay(f.day, -days) + "T09:00", f.doctor.timezone),
        findings: { private: "Private clinical findings" },
      },
    });
  const r = await run(f, ["encounters.unsigned_aging"]);
  expect(r.results["encounters.unsigned_aging"].value).toBe(2);
  expect(r.results["encounters.unsigned_aging"].breakdown?.map((b) => b.value)).toEqual([1, 1, 0]);
  expect(
    (await run(f, ["encounters.unsigned_aging"], { location: f.location.id })).results[
      "encounters.unsigned_aging"
    ].value,
  ).toBe(1);
  expect(JSON.stringify(r.snapshot)).not.toContain("Private clinical findings");
});
it("enforces cost, clinical and staff permissions independently of report access and rechecks saved exports after role loss", async () => {
  const f = await fixture();
  const front = visibleDefinitions(f.front).map((d) => d.id);
  expect(front).toContain("inventory.known_positions");
  expect(front).toContain("schedule.utilization");
  for (const k of [
    "purchasing.receipt_cost",
    "purchasing.open_lines",
    "workforce.scheduled_minutes",
    "workforce.gap_minutes",
    "tasks.clinical.aging",
    "encounters.unsigned_aging",
  ])
    await expect(run(f, [k], {}, f.front)).rejects.toThrow("current role");
  await expect(run(f, ["tasks.clinical.aging"], {}, f.admin)).rejects.toThrow("current role");
  await expect(run(f, ["purchasing.receipt_cost"], {}, f.tech)).rejects.toThrow("current role");
  const r = await run(f, ["purchasing.receipt_cost"]);
  await owner.membership.update({
    where: { userId_practiceId: { userId: f.doctor.userId, practiceId: f.doctor.practiceId } },
    data: { roles: ["FRONT_DESK"] },
  });
  const changed = { ...f.doctor, roles: ["FRONT_DESK"] as Context["roles"] };
  await expect(reportCsv(changed, r.id, "sources")).rejects.toThrow("current role");
  expect((await reportingWorkspace(changed)).historyTotal).toBe(0);
});
it("rejects unsupported scopes and cross-practice filters instead of silently broadening operational data", async () => {
  const f = await fixture(),
    other = await fixture();
  await expect(
    run(f, ["workforce.scheduled_minutes"], { provider: f.doctor.userId }),
  ).rejects.toThrow("does not support provider");
  await expect(run(f, ["tasks.operations.aging"], { location: f.location.id })).rejects.toThrow(
    "does not support location",
  );
  await expect(run(f, ["schedule.utilization"], { location: other.location.id })).rejects.toThrow(
    "belonging to this practice",
  );
});
it("exports complete version-three evidence with blank unknown values, ratio parts and stable saved source state", async () => {
  const f = await fixture();
  await hours(f);
  await appointment(f);
  const r = await run(f, ["schedule.utilization", "workforce.gap_minutes"]);
  expect(r.snapshot.schemaVersion).toBe(3);
  const summaryText = await reportCsv(f.doctor, r.id, "summary"),
    sourcesText = await reportCsv(f.doctor, r.id, "sources");
  const summary = parse(summaryText, { columns: true }) as Record<string, string>[],
    rows = parse(sourcesText, { columns: true }) as Record<string, string>[];
  expect(summary.find((s) => s.metric_id === "schedule.utilization")).toMatchObject({
    value: "1250",
    ratio_numerator_minutes: "60",
    ratio_denominator_minutes: "480",
  });
  expect(summary.find((s) => s.metric_id === "workforce.gap_minutes")).toMatchObject({
    value: "",
    unavailable_reason: "No active coverage targets apply to the selected dates and location.",
  });
  expect(rows.some((s) => s.bookable_minutes === "480" && s.reserved_minutes === "60")).toBe(true);
  await appointment(f, "10:00", "11:00");
  expect(await reportCsv(f.doctor, r.id, "summary")).toBe(summaryText);
  expect(await reportCsv(f.doctor, r.id, "sources")).toBe(sourcesText);
  expect((await run(f, ["schedule.utilization"])).results["schedule.utilization"].value).toBe(2500);
});
it("exports stock quantity units and exact recorded costs without treating them as valuation", async () => {
  const f = await fixture(todayKey("America/Boise"));
  await purchasing(f);
  const r = await run(f, ["inventory.known_positions", "purchasing.receipt_cost"]);
  const rows = parse(await reportCsv(f.doctor, r.id, "sources"), { columns: true }) as Record<
    string,
    string
  >[];
  expect(rows.find((s) => s.metric_id === "inventory.known_positions")).toMatchObject({
    quantity: "3",
    stock_unit: "frame",
  });
  expect(rows.find((s) => s.metric_id === "purchasing.receipt_cost")).toMatchObject({
    quantity: "3",
    contribution_decimal: "37.02",
    currency: "USD",
  });
});
it("coverage gaps reflect breaks and approved absences without exporting private absence notes or altering planned minutes", async () => {
  const f = await fixture(),
    s = await staff(f),
    a = await assignment(f, s);
  await target(f, s, 1);
  await owner.coverageBreak.create({
    data: {
      practiceId: f.doctor.practiceId,
      coverageId: a.id,
      sourceStaffId: s.person.id,
      startsAt: at(f, "10:00"),
      endsAt: at(f, "10:30"),
      actorName: "Synthetic",
    },
  });
  await owner.staffLeave.create({
    data: {
      practiceId: f.doctor.practiceId,
      staffId: s.person.id,
      startsAt: at(f, "13:00"),
      endsAt: at(f, "15:00"),
      status: "APPROVED",
      requestNote: "Private employee absence reason",
      decisionReason: "Private decision",
      actorName: "Synthetic",
    },
  });
  const r = await run(f, ["workforce.gap_minutes", "workforce.scheduled_minutes"]);
  expect(r.results["workforce.gap_minutes"].value).toBe(150);
  expect(r.results["workforce.scheduled_minutes"].value).toBe(480);
  expect(JSON.stringify(r.snapshot)).not.toMatch(
    /Private employee absence reason|Private decision/,
  );
  expect(await reportCsv(f.doctor, r.id, "sources")).not.toContain("Private employee");
});
it("rejects oversized operational source cohorts instead of returning truncated schedule values", async () => {
  const f = await fixture();
  await owner.appointment.createMany({
    data: Array.from({ length: 5001 }, () => ({
      practiceId: f.doctor.practiceId,
      patientId: f.patient.id,
      locationId: f.location.id,
      providerId: f.doctor.userId,
      startsAt: at(f, "09:00"),
      endsAt: at(f, "09:30"),
      status: "NO_SHOW" as const,
      reason: "Synthetic capacity source",
    })),
  });
  await expect(run(f, ["schedule.no_shows"])).rejects.toThrow("exceeds 5,000");
  expect(await owner.reportRun.count({ where: { practiceId: f.doctor.practiceId } })).toBe(0);
});
