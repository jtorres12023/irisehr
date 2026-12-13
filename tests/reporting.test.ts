import { it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import type { Context } from "../src/lib/auth";
import { clinicWindow } from "../src/lib/reporting/contract";
import { metricDefinitions } from "../src/lib/reporting/definitions";
import {
  generateReport,
  reportingWorkspace,
  reportCsv,
  visibleDefinitions,
  definitionFingerprint,
  type ReportSnapshot,
} from "../src/lib/reporting/service";
import { parse } from "csv-parse/sync";
const csvRows = (text: string) => parse(text, { columns: true }) as Record<string, string>[];
const tag = randomUUID(),
  owner = makeClient(process.env.DIRECT_DATABASE_URL);
const actors = {
  doctor: { id: "report-doc-" + tag, roles: ["ADMIN", "OPTOMETRIST"] as const },
  front: { id: "report-front-" + tag, roles: ["FRONT_DESK"] as const },
  tech: { id: "report-tech-" + tag, roles: ["TECHNICIAN"] as const },
  admin: { id: "report-admin-" + tag, roles: ["ADMIN"] as const },
};
beforeAll(async () => {
  for (const a of Object.values(actors))
    await owner.user.create({
      data: {
        id: a.id,
        name: "Synthetic " + a.roles.join("/"),
        email: a.id + "@example.test",
        passwordHash: "unused",
      },
    });
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
let index = 0;
async function fixture(day = "2026-04-" + String(++index).padStart(2, "0")) {
  const practice = await owner.practice.create({
    data: {
      id: "report-practice-" + randomUUID(),
      name: "Synthetic reporting",
      address: "Synthetic",
      timezone: "America/Boise",
    },
  });
  const contexts = {} as Record<keyof typeof actors, Context>;
  for (const [key, a] of Object.entries(actors)) {
    await owner.membership.create({
      data: { userId: a.id, practiceId: practice.id, roles: [...a.roles] },
    });
    contexts[key as keyof typeof actors] = {
      userId: a.id,
      name: "Synthetic report operator",
      email: a.id + "@example.test",
      practiceId: practice.id,
      practiceName: practice.name,
      address: practice.address,
      timezone: practice.timezone,
      roles: [...a.roles],
    };
  }
  const location = await owner.location.create({
      data: { practiceId: practice.id, name: "Main", address: "Synthetic" },
    }),
    annex = await owner.location.create({
      data: { practiceId: practice.id, name: "Annex", address: "Synthetic" },
    }),
    patient = await owner.patient.create({
      data: {
        practiceId: practice.id,
        mrn: randomUUID(),
        firstName: "Synthetic",
        lastName: "Private patient surname " + randomUUID(),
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
function input(f: F, extra: Record<string, unknown> = {}, ctx = f.doctor) {
  return {
    operationKey: randomUUID(),
    title: "Synthetic practice report",
    from: f.day,
    through: f.day,
    location: "",
    provider: "",
    metrics: ["appointments.starts"],
    reviewed: true,
    reviewedTimezone: ctx.timezone,
    registryFingerprint: definitionFingerprint(ctx),
    ...extra,
  };
}
async function generate(f: F, extra: Record<string, unknown> = {}, ctx = f.doctor) {
  return generateReport(ctx, input(f, extra, ctx));
}
async function snapshot(id: string) {
  return (await owner.reportRun.findUniqueOrThrow({ where: { id } }))
    .snapshot as unknown as ReportSnapshot;
}
async function appointment(
  f: F,
  startsAt = new Date(f.window.start),
  extra: Record<string, unknown> = {},
) {
  return owner.appointment.create({
    data: {
      practiceId: f.doctor.practiceId,
      patientId: f.patient.id,
      locationId: f.location.id,
      providerId: f.doctor.userId,
      startsAt,
      endsAt: new Date(+startsAt + 1800000),
      reason: "Private appointment reason",
      ...extra,
    },
  });
}
async function task(f: F, extra: Record<string, unknown> = {}) {
  return owner.workTask.create({
    data: {
      practiceId: f.doctor.practiceId,
      patientId: f.patient.id,
      visibility: "OPERATIONS",
      title: "Private operational task title",
      note: "Private task note",
      dueOn: f.day,
      status: "OPEN",
      actorId: f.doctor.userId,
      actorName: f.doctor.name,
      ...extra,
    },
  });
}
async function encounter(f: F, extra: Record<string, unknown> = {}) {
  return owner.encounter.create({
    data: {
      practiceId: f.doctor.practiceId,
      patientId: f.patient.id,
      providerId: f.doctor.userId,
      template: "COMPREHENSIVE",
      findings: { private: "Private clinical findings" },
      createdAt: new Date(f.window.start),
      ...extra,
    },
  });
}
it("defines unique versioned metrics with explicit units, date bases, meanings, exclusions and planned availability", () => {
  expect(new Set(metricDefinitions.map((d) => d.id)).size).toBe(metricDefinitions.length);
  for (const d of metricDefinitions) {
    expect(d.version).toBeGreaterThan(0);
    expect(d.meaning.length).toBeGreaterThan(10);
    expect(d.includes).toBeTruthy();
    expect(d.excludes).toBeTruthy();
    expect(d.interpretation).toBeTruthy();
    expect(d.unit).toBeTruthy();
    if (d.state === "planned") expect(d.basis).toBe("unavailable");
  }
});
it("converts inclusive clinic days to half-open UTC windows through both DST changes and leap days", () => {
  const spring = clinicWindow("2026-03-08", "2026-03-08", "America/Boise"),
    fall = clinicWindow("2026-11-01", "2026-11-01", "America/Boise");
  expect(spring.start).toBe("2026-03-08T07:00:00.000Z");
  expect((+new Date(spring.endExclusive) - +new Date(spring.start)) / 3600000).toBe(23);
  expect((+new Date(fall.endExclusive) - +new Date(fall.start)) / 3600000).toBe(25);
  expect(clinicWindow("2024-02-29", "2024-02-29", "UTC").days).toBe(1);
  expect(() => clinicWindow("2026-02-29", "2026-03-01", "UTC")).toThrow();
  expect(() => clinicWindow("2026-02-02", "2026-01-01", "UTC")).toThrow("1–366");
  expect(() => clinicWindow("2024-01-01", "2025-01-01", "UTC")).toThrow("1–366");
  expect(() => clinicWindow("2026-01-01", "2026-01-01", "bad/timezone")).toThrow("timezone");
});
it("counts appointment starts using exact inclusive/exclusive DST boundaries and preserves cancelled/no-show statuses", async () => {
  const f = await fixture("2026-03-08"),
    start = new Date(f.window.start),
    end = new Date(f.window.endExclusive);
  await appointment(f, new Date(+start - 1));
  const a = await appointment(f, start, { status: "CANCELLED" }),
    b = await appointment(f, new Date(+end - 1), { status: "NO_SHOW" });
  await appointment(f, end);
  const s = await snapshot((await generate(f)).id);
  expect(s.results[0].value).toBe(2);
  expect(s.results[0].rows.map((r) => r.id).sort()).toEqual([a.id, b.id].sort());
  expect(s.mode).toBe("SYNTHETIC_LOCAL");
});
it("counts date-only current operational workload without converting dates or exposing clinical task text", async () => {
  const f = await fixture();
  const a = await task(f),
    b = await task(f, { status: "IN_PROGRESS" });
  await task(f, { status: "COMPLETED" });
  await task(f, { visibility: "CLINICAL" });
  await task(f, { dueOn: "2020-01-01" });
  const s = await snapshot(
    (await generate(f, { metrics: ["tasks.operations.active_due"] }, f.front)).id,
  );
  expect(s.results[0].value).toBe(2);
  expect(s.results[0].rows.map((r) => r.id).sort()).toEqual([a.id, b.id].sort());
  expect(JSON.stringify(s)).not.toContain("Private task");
  expect(s.results[0].definition.basis).toBe("date");
  expect(s.results[0].rows.find((r) => r.id === a.id)?.href).toBe(`/work/${a.id}`);
});
it("counts current draft creation cohorts and resolves provider/location scope through the documented source", async () => {
  const f = await fixture(),
    a = await appointment(f),
    linked = await encounter(f, { appointmentId: a.id });
  await encounter(f);
  await encounter(f, { createdAt: new Date(+new Date(f.window.start) - 1) });
  await encounter(f, { status: "SIGNED", signedAt: new Date() });
  const s = await snapshot(
    (
      await generate(f, {
        metrics: ["encounters.unsigned_created"],
        location: f.location.id,
        provider: f.doctor.userId,
      })
    ).id,
  );
  expect(s.results[0].value).toBe(1);
  expect(s.results[0].rows[0].id).toBe(linked.id);
  expect(JSON.stringify(s)).not.toContain("Private clinical findings");
  expect(
    (await snapshot((await generate(f, { metrics: ["encounters.unsigned_created"] })).id))
      .results[0].value,
  ).toBe(2);
});
it("enforces compatible filters and scoped membership options without silently broadening queries", async () => {
  const f = await fixture(),
    other = await fixture();
  await appointment(f);
  await appointment(f, undefined, { locationId: f.annex.id });
  expect(
    (await snapshot((await generate(f, { location: f.location.id, provider: f.doctor.userId })).id))
      .results[0].value,
  ).toBe(1);
  await expect(
    generate(f, {
      location: f.location.id,
      metrics: ["appointments.starts", "tasks.operations.active_due"],
    }),
  ).rejects.toThrow("does not support location");
  await expect(
    generate(f, { provider: f.doctor.userId, metrics: ["inventory.movements_recorded"] }),
  ).rejects.toThrow("does not support provider");
  await expect(generate(f, { location: other.location.id })).rejects.toThrow(
    "belonging to this practice",
  );
  await expect(generate(f, { provider: f.front.userId })).rejects.toThrow(
    "belonging to this practice",
  );
});
it("does not expose restricted metrics or manufacture financial, attendance or follow-through values", async () => {
  const f = await fixture();
  expect(visibleDefinitions(f.front).some((d) => d.id.startsWith("encounters"))).toBe(false);
  expect(visibleDefinitions(f.tech).some((d) => d.domain === "Financial")).toBe(false);
  expect(visibleDefinitions(f.admin).some((d) => d.domain === "Clinical")).toBe(false);
  await expect(generate(f, { metrics: ["encounters.unsigned_created"] }, f.front)).rejects.toThrow(
    "current role",
  );
  await expect(generate(f, { metrics: ["workforce.approved_hours"] })).rejects.toThrow("planned");
  await expect(generate(f, { metrics: ["not-a-metric"] })).rejects.toThrow("current role");
  const s = await snapshot((await generate(f)).id);
  expect(s.results[0].value).toBe(0);
  expect(s.results).toHaveLength(1);
});
it("captures stable report values, source versions, definitions, scope labels and byte-identical exports after source edits", async () => {
  const f = await fixture(),
    a = await appointment(f),
    r = await generate(f),
    before = await reportCsv(f.doctor, r.id, "summary");
  await owner.appointment.update({
    where: { id: a.id },
    data: { status: "CANCELLED", version: 2, startsAt: new Date(f.window.endExclusive) },
  });
  await owner.location.update({ where: { id: f.location.id }, data: { name: "Renamed location" } });
  expect(await reportCsv({ ...f.doctor, timezone: "UTC" }, r.id, "summary")).toBe(before);
  expect((await snapshot(r.id)).results[0].rows[0]).toMatchObject({
    version: 1,
    status: "SCHEDULED",
    locationName: "Main",
  });
  expect((await snapshot((await generate(f)).id)).results[0].value).toBe(0);
  const audit = await owner.auditEvent.findMany({ where: { entityId: r.id } });
  expect(audit.some((e) => e.action === "REPORT_GENERATED")).toBe(true);
  expect(audit.some((e) => e.action === "REPORT_EXPORTED")).toBe(true);
});
it("deduplicates same-key concurrent report requests and rejects changed settings under the original key", async () => {
  const f = await fixture(),
    d = input(f);
  const results = await Promise.all([generateReport(f.doctor, d), generateReport(f.doctor, d)]);
  expect(results[0].id).toBe(results[1].id);
  expect(await owner.reportRun.count({ where: { practiceId: f.doctor.practiceId } })).toBe(1);
  await expect(generateReport(f.doctor, { ...d, title: "Different report" })).rejects.toThrow(
    "request key",
  );
  expect((await generateReport({ ...f.doctor, timezone: "UTC" }, d)).id).toBe(results[0].id);
});
it("requires review and the current dictionary/timezone while retaining unchanged retries", async () => {
  const f = await fixture();
  await expect(generate(f, { reviewed: false })).rejects.toThrow();
  await expect(generate(f, { registryFingerprint: "0".repeat(64) })).rejects.toThrow(
    "definitions or practice timezone changed",
  );
  await expect(generate(f, { reviewedTimezone: "UTC" })).rejects.toThrow("timezone changed");
  await expect(
    generate(f, { metrics: ["appointments.starts", "appointments.starts"] }),
  ).rejects.toThrow("once");
  await expect(generate(f, { from: "2026-04-31" })).rejects.toThrow();
});
it("keeps snapshots private to their creator and practice even when another user is an administrator", async () => {
  const f = await fixture(),
    other = await fixture(),
    r = await generate(f);
  expect((await reportingWorkspace(f.front)).historyTotal).toBe(0);
  await expect(reportingWorkspace(f.admin, { run: r.id })).rejects.toThrow("unavailable");
  await expect(reportCsv(other.doctor, r.id, "summary")).rejects.toThrow("unavailable");
  expect((await reportingWorkspace(f.doctor, { run: r.id })).selected?.id).toBe(r.id);
  await expect(reportCsv(f.front, r.id, "sources")).rejects.toThrow("unavailable");
});
it("revalidates permissions on saved snapshots and hides whole reports after loss of clinical access", async () => {
  const f = await fixture(),
    r = await generate(f, { metrics: ["appointments.starts", "encounters.unsigned_created"] });
  await owner.membership.update({
    where: { userId_practiceId: { userId: f.doctor.userId, practiceId: f.doctor.practiceId } },
    data: { roles: ["FRONT_DESK"] },
  });
  const changed = { ...f.doctor, roles: ["FRONT_DESK"] as Context["roles"] };
  await expect(reportCsv(f.doctor, r.id, "summary")).rejects.toThrow("access changed");
  expect((await reportingWorkspace(changed)).historyTotal).toBe(0);
  await expect(reportCsv(changed, r.id, "sources")).rejects.toThrow("current role");
  await expect(reportingWorkspace(changed, { run: r.id })).rejects.toThrow("current role");
});
it("rejects inactive accounts or memberships on generation, browsing and exporting", async () => {
  const f = await fixture(),
    r = await generate(f);
  await owner.membership.update({
    where: { userId_practiceId: { userId: f.doctor.userId, practiceId: f.doctor.practiceId } },
    data: { active: false },
  });
  await expect(generate(f)).rejects.toThrow("access changed");
  await expect(reportingWorkspace(f.doctor)).rejects.toThrow("access changed");
  await expect(reportCsv(f.doctor, r.id, "summary")).rejects.toThrow("access changed");
});
it("paginates complete source evidence and exports all records with explicit synthetic/date/version metadata", async () => {
  const f = await fixture();
  for (let i = 0; i < 25; i++)
    await appointment(f, new Date(+new Date(f.window.start) + i * 60000));
  const r = await generate(f),
    w = await reportingWorkspace(f.doctor, { run: r.id }),
    next = await reportingWorkspace(f.doctor, { run: r.id, sourcePage: "2" });
  expect(w.selected?.sourceTotal).toBe(25);
  expect(w.selected?.sourceRows).toHaveLength(20);
  expect(next.selected?.sourceRows).toHaveLength(5);
  expect(w.selected?.results[0].value).toBe(25);
  const csv = csvRows(await reportCsv(f.doctor, r.id, "sources"));
  expect(csv).toHaveLength(25);
  expect(csv[0]).toMatchObject({
    data_mode: "SYNTHETIC_LOCAL",
    clinic_timezone: f.doctor.timezone,
    definition_version: "1",
    contribution: "1",
  });
  expect(csv.reduce((n, row) => n + Number(row.contribution), 0)).toBe(25);
  expect(JSON.stringify(csv)).not.toContain(f.patient.lastName);
});
it("paginates owned report history independently from source pages", async () => {
  const f = await fixture();
  for (let i = 0; i < 21; i++) await generate(f, { title: "Synthetic snapshot " + i });
  const w = await reportingWorkspace(f.doctor),
    next = await reportingWorkspace(f.doctor, { historyPage: "2", sourcePage: "2" });
  expect(w.historyTotal).toBe(21);
  expect(w.history).toHaveLength(20);
  expect(next.history).toHaveLength(1);
  expect(next.sourcePage).toBe(2);
});
it("escapes multiline/quoted spreadsheet formula text without losing CSV structure or leaking clinical details", async () => {
  const f = await fixture(),
    title = '=SUM(1,2)\n"Quoted report"';
  await owner.location.update({
    where: { id: f.location.id },
    data: { name: '=HYPERLINK("bad")' },
  });
  await appointment(f);
  const r = await generate(f, { title });
  const summary = csvRows(await reportCsv(f.doctor, r.id, "summary")),
    sources = csvRows(await reportCsv(f.doctor, r.id, "sources"));
  expect(summary[0].report_title).toBe("'" + title);
  expect(sources[0].source_location.startsWith("'=")).toBe(true);
  expect(sources[0].source_url).toMatch(/^\/appointments\//);
  await expect(reportCsv(f.doctor, r.id, "wrong")).rejects.toThrow("summary or source");
});
it("enforces immutable report storage, owner/tenant defaults and portal denial at database boundaries", async () => {
  const f = await fixture(),
    r = await generate(f),
    row = await owner.reportRun.findUniqueOrThrow({ where: { id: r.id } });
  await expect(
    owner.reportRun.update({ where: { id: r.id }, data: { title: "Rewritten" } }),
  ).rejects.toThrow();
  await expect(owner.reportRun.delete({ where: { id: r.id } })).rejects.toThrow();
  expect(await inPractice(f.doctor.practiceId, (tx) => tx.reportRun.count())).toBe(0);
  expect(
    await inPractice(f.doctor.practiceId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.report_user_id',${f.front.userId},true)`;
      return tx.reportRun.count();
    }),
  ).toBe(0);
  expect(
    await inPractice(f.doctor.practiceId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.report_user_id',${f.doctor.userId},true)`;
      await tx.$executeRaw`SELECT set_config('app.portal_patient_id','synthetic-portal',true)`;
      return tx.reportRun.count();
    }),
  ).toBe(0);
  await expect(
    inPractice(f.doctor.practiceId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.report_user_id',${f.front.userId},true)`;
      return tx.reportRun.create({
        data: {
          ...row,
          id: randomUUID(),
          operationKey: randomUUID(),
          filters: row.filters as Prisma.InputJsonValue,
          snapshot: row.snapshot as Prisma.InputJsonValue,
        },
      });
    }),
  ).rejects.toThrow();
});
it("rejects oversized source cohorts instead of silently truncating results or saving a partial snapshot", async () => {
  const f = await fixture();
  await owner.workTask.createMany({
    data: Array.from({ length: 5001 }, () => ({
      practiceId: f.doctor.practiceId,
      patientId: f.patient.id,
      visibility: "OPERATIONS",
      title: "Synthetic capacity fixture",
      dueOn: f.day,
      actorId: f.doctor.userId,
      actorName: f.doctor.name,
    })),
  });
  await expect(generate(f, { metrics: ["tasks.operations.active_due"] })).rejects.toThrow(
    "exceeds 5,000",
  );
  expect(await owner.reportRun.count({ where: { practiceId: f.doctor.practiceId } })).toBe(0);
});
it("counts physical movement recording activity, not effective quantities or lot-only attribution", async () => {
  const { saveInventory } = await import("../src/lib/inventory/service");
  const { saveStockOperation, stockOperationsWorkspace } =
    await import("../src/lib/inventory/operations-service");
  const { saveInventoryReporting, inventoryReportingWorkspace } =
    await import("../src/lib/inventory/reporting-service");
  const { todayKey } = await import("../src/lib/format");
  const f = await fixture(todayKey("America/Boise")),
    key = () => ({ operationKey: randomUUID(), reason: "Synthetic reporting stock source" });
  const item = await saveInventory(f.doctor, {
    kind: "ITEM",
    version: 0,
    item: {
      sku: "REPORT-" + randomUUID(),
      name: "Synthetic report frame",
      category: "FRAMES",
      stockUnit: "frame",
      manufacturer: "",
      model: "",
      variant: "",
      notes: "",
      active: true,
    },
    ...key(),
  });
  const a = await saveInventory(f.doctor, {
      kind: "LOCATION",
      itemId: item.itemId,
      itemVersion: 1,
      locationId: f.location.id,
      ...key(),
    }),
    b = await saveInventory(f.doctor, {
      kind: "LOCATION",
      itemId: item.itemId,
      itemVersion: 1,
      locationId: f.annex.id,
      ...key(),
    });
  for (const [stockId, quantity] of [
    [a.id, "10"],
    [b.id, "0"],
  ])
    await saveInventory(f.doctor, {
      kind: "OPENING",
      itemId: item.itemId,
      itemVersion: 1,
      stockId,
      stockVersion: 1,
      quantity,
      effectiveOn: "2020-01-01",
      reviewed: true,
      ...key(),
    });
  const post = async (extra: Record<string, unknown>) => {
    const w = await stockOperationsWorkspace(f.doctor, item.itemId, { stock: a.id });
    return saveStockOperation(f.doctor, {
      itemId: item.itemId,
      stockId: a.id,
      date: w.date,
      sourceFingerprint: w.sourceFingerprint,
      reference: "",
      reviewed: true,
      ...key(),
      ...extra,
    });
  };
  await post({ kind: "COUNT", observed: "10" });
  const moved = await post({ kind: "TRANSFER", quantity: "3", destinationId: b.id });
  await post({ kind: "REVERSAL", originalId: moved.id });
  let w = await inventoryReportingWorkspace(f.doctor);
  const lot = await saveInventoryReporting(f.doctor, {
    kind: "LOT",
    itemId: item.itemId,
    code: "REPORT-LOT",
    expiresOn: "",
    sourceFingerprint: w.sourceFingerprint,
    reviewed: true,
    ...key(),
  });
  w = await inventoryReportingWorkspace(f.doctor);
  await saveInventoryReporting(f.doctor, {
    kind: "ALLOCATE",
    stockId: a.id,
    lotId: lot.id,
    quantity: "2",
    direction: "ASSIGN",
    sourceFingerprint: w.sourceFingerprint,
    reviewed: true,
    ...key(),
  });
  const s = await snapshot(
    (await generate(f, { metrics: ["inventory.movements_recorded"] }, f.front)).id,
  );
  expect(s.results[0].value).toBe(7);
  expect(s.results[0].definition.unit).toBe("ledger entries");
  expect(
    (
      await snapshot(
        (await generate(f, { metrics: ["inventory.movements_recorded"], location: f.location.id }))
          .id,
      )
    ).results[0].value,
  ).toBe(4);
});
