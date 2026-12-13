import { it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { parse } from "csv-parse/sync";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import type { Context } from "../src/lib/auth";
import {
  generateReport,
  reportingWorkspace,
  reportCsv,
  definitionFingerprint,
  type ReportSnapshot,
} from "../src/lib/reporting/service";
import { financialDefinitions } from "../src/lib/reporting/financial-definitions";
import {
  financialFixture,
  scenario,
  charges,
  entry,
  allocate,
  control,
  at,
  type FinancialFixture,
} from "./helpers/financial-fixture";
import { shiftDay } from "../src/lib/scheduling/calendar";
const owner = makeClient(process.env.DIRECT_DATABASE_URL),
  tag = randomUUID();
const actors = {
  doctor: { id: "fin-report-doc-" + tag, roles: ["ADMIN", "OPTOMETRIST"] as const },
  front: { id: "fin-report-front-" + tag, roles: ["FRONT_DESK"] as const },
  tech: { id: "fin-report-tech-" + tag, roles: ["TECHNICIAN"] as const },
};
beforeAll(async () => {
  for (const a of Object.values(actors))
    await owner.user.create({
      data: {
        id: a.id,
        name: "Synthetic financial reporter",
        email: a.id + "@example.test",
        passwordHash: "unused",
      },
    });
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
async function context() {
  const practice = await owner.practice.create({
    data: {
      id: "financial-report-" + randomUUID(),
      name: "Synthetic reporting",
      address: "Synthetic",
      timezone: "America/Boise",
    },
  });
  const ctx = {} as Record<keyof typeof actors, Context>;
  for (const [k, a] of Object.entries(actors)) {
    await owner.membership.create({
      data: { userId: a.id, practiceId: practice.id, roles: [...a.roles] },
    });
    ctx[k as keyof typeof actors] = {
      userId: a.id,
      name: "Synthetic financial reporter",
      email: a.id + "@example.test",
      practiceId: practice.id,
      practiceName: practice.name,
      address: practice.address,
      timezone: practice.timezone,
      roles: [...a.roles],
    };
  }
  return ctx;
}
const keys = financialDefinitions.map((d) => d.id),
  csv = (s: string) => parse(s, { columns: true }) as Record<string, string>[];
async function run(ctx: Context, extra: Record<string, unknown> = {}) {
  const r = await generateReport(ctx, {
    operationKey: randomUUID(),
    title: "Synthetic financial overview",
    from: "2026-06-14",
    through: "2026-06-15",
    location: "",
    provider: "",
    metrics: keys,
    reviewed: true,
    reviewedTimezone: ctx.timezone,
    registryFingerprint: definitionFingerprint(ctx),
    ...extra,
  });
  return {
    id: r.id,
    snapshot: (await owner.reportRun.findUniqueOrThrow({ where: { id: r.id } }))
      .snapshot as unknown as ReportSnapshot,
  };
}
const value = (s: ReportSnapshot, key: string) =>
  s.results.find((r) => r.definition.id === "financial." + key)!.value;
async function base() {
  const c = await context(),
    f = await scenario(owner, c.doctor);
  return { ...c, f };
}
it("computes exact cutoff balances, period flows and distinct receipt provenance from the existing ledger", async () => {
  const { doctor, f } = await base(),
    { snapshot: s } = await run(doctor);
  expect(s.schemaVersion).toBe(2);
  expect(value(s, "charges")).toBe(0);
  expect(value(s, "adjustments")).toBe(-3000);
  expect(value(s, "recorded_payments")).toBe(6000);
  expect(value(s, "insurer_payments")).toBe(8000);
  expect(value(s, "patient_balance")).toBe(8000);
  expect(value(s, "insurance_balance")).toBe(6000);
  expect(value(s, "credit")).toBe(1000);
  expect(value(s, "net_balance")).toBe(13000);
  expect(s.finance).toMatchObject({
    manualReceiptsMinor: 4000,
    portalReceiptsMinor: 2000,
    payerReceiptsMinor: 8000,
    openingMinor: 30000,
    closingMinor: 13000,
    equationDifferenceMinor: 0,
    bankSettlement: "UNAVAILABLE",
  });
  expect(s.results.every((r) => r.rows.reduce((n, x) => n + x.contribution, 0) === r.value)).toBe(
    true,
  );
  expect(JSON.stringify(s)).not.toContain("Private financial description");
  expect(JSON.stringify(s)).not.toContain("Private collection note");
  expect(s.finance!.evidence.some((r) => r.originalId === f.manual.id)).toBe(false);
});
it("reconciles clinic-day openings, closings, signed categories and noncash allocations", async () => {
  const { doctor } = await base(),
    { snapshot: s } = await run(doctor);
  expect(s.finance!.daily).toHaveLength(2);
  expect(s.finance!.daily[0]).toMatchObject({
    openingMinor: 30000,
    manualReceiptsMinor: 4000,
    allocationMinor: 3000,
    closingMinor: 26000,
    differenceMinor: 0,
  });
  expect(s.finance!.daily[1]).toMatchObject({
    openingMinor: 26000,
    portalReceiptsMinor: 2000,
    payerReceiptsMinor: 8000,
    adjustmentsMinor: -3000,
    transfersMinor: 0,
    allocationMinor: 2000,
    closingMinor: 13000,
    differenceMinor: 0,
  });
  expect(value(s, "reconciliation")).toBe(-17000);
});
it("reconstructs balances before a later void instead of filtering on the invoice's current state", async () => {
  const { doctor } = await context(),
    f = await financialFixture(owner, doctor);
  await charges(owner, f, at("2026-06-14"));
  await entry(owner, f, at("2026-06-16"), "VOID", -10000, {
    invoiceId: f.invoiceId,
    responsibility: "PATIENT",
  });
  await entry(owner, f, at("2026-06-16"), "VOID", -20000, {
    invoiceId: f.invoiceId,
    responsibility: "INSURANCE_PENDING",
  });
  await owner.billingInvoice.update({
    where: { id: f.invoiceId },
    data: { status: "VOID", voidedAt: at("2026-06-16") },
  });
  expect(value((await run(doctor)).snapshot, "net_balance")).toBe(30000);
  const after = (await run(doctor, { through: "2026-06-16" })).snapshot;
  expect(value(after, "net_balance")).toBe(0);
  expect(value(after, "adjustments")).toBe(-30000);
});
it("applies allocations only at their own recording cutoff and never counts them as another receipt", async () => {
  const { doctor } = await context(),
    f = await financialFixture(owner, doctor);
  await charges(owner, f);
  const p = await entry(owner, f, at("2026-06-14"), "PAYMENT", -4000, { method: "CASH" });
  await allocate(owner, f, p.id, 4000, at("2026-06-16"));
  let s = (await run(doctor)).snapshot;
  expect(value(s, "patient_balance")).toBe(10000);
  expect(value(s, "credit")).toBe(4000);
  s = (await run(doctor, { through: "2026-06-16" })).snapshot;
  expect(value(s, "patient_balance")).toBe(6000);
  expect(value(s, "credit")).toBe(0);
  expect(value(s, "recorded_payments")).toBe(4000);
  expect(value(s, "net_balance")).toBe(26000);
});
it("keeps the original payment through the cutoff and subtracts a later reversal on its correction day", async () => {
  const { doctor } = await context(),
    f = await financialFixture(owner, doctor);
  await charges(owner, f);
  const p = await entry(owner, f, at("2026-06-14"), "PAYMENT", -2500, { method: "CASH" });
  await entry(owner, f, at("2026-06-16"), "REVERSAL", 2500, { reversesId: p.id });
  expect(value((await run(doctor)).snapshot, "credit")).toBe(2500);
  const s = (await run(doctor, { from: "2026-06-16", through: "2026-06-16" })).snapshot;
  expect(value(s, "recorded_payments")).toBe(-2500);
  expect(value(s, "credit")).toBe(0);
  expect(s.finance!.daily[0]).toMatchObject({
    manualReceiptsMinor: -2500,
    changeMinor: 2500,
    differenceMinor: 0,
  });
});
it("retains remittance simulations and reconstructs all reversed payer/adjustment/transfer legs", async () => {
  const { doctor, f } = await base();
  for (const e of [f.payer, f.insAdj, f.out, f.into])
    await entry(owner, f, at("2026-06-16"), "REVERSAL", -e.amountMinor, {
      invoiceId: f.invoiceId,
      lineId: e.lineId,
      responsibility: e.responsibility,
      reversesId: e.id,
    });
  const before = (await run(doctor)).snapshot;
  expect(value(before, "insurer_payments")).toBe(8000);
  const after = (await run(doctor, { through: "2026-06-16" })).snapshot;
  expect(value(after, "insurer_payments")).toBe(0);
  expect(value(after, "insurance_balance")).toBe(20000);
  expect(value(after, "patient_balance")).toBe(4000);
  expect(value(after, "adjustments")).toBe(-1000);
  expect(after.finance!.evidence.filter((r) => r.originalId === f.payer.id)[0].provenance).toBe(
    "REMITTANCE_SANDBOX",
  );
});
it("reuses FIFO/line-aware responsibility aging and keeps both bucket totals equal to cutoff balances", async () => {
  const { doctor } = await base(),
    s = (await run(doctor)).snapshot;
  expect(s.finance!.patientAging).toEqual([4000, 4000, 0, 0]);
  expect(s.finance!.insuranceAging).toEqual([0, 6000, 0, 0]);
  expect(
    s.results.find((r) => r.definition.id === "financial.aging")!.breakdown!.map((b) => b.value),
  ).toEqual([4000, 4000, 0, 0]);
});
it("uses immutable task versions at cutoff rather than the current resolved control", async () => {
  const { doctor, f } = await base();
  const resolved = { ...f.task, status: "RESOLVED", version: 2, updatedAt: at("2026-06-16") };
  await owner.collectionTask.update({
    where: { id: f.task.id },
    data: { status: "RESOLVED", version: 2 },
  });
  await owner.collectionEvent.create({
    data: {
      practiceId: doctor.practiceId,
      patientId: f.patientId,
      taskId: f.task.id,
      kind: "TASK_UPDATED",
      data: { after: JSON.parse(JSON.stringify(resolved)) as Prisma.InputJsonValue },
      actorId: doctor.userId,
      actorName: doctor.name,
      createdAt: at("2026-06-16"),
    },
  });
  const before = (await run(doctor)).snapshot;
  expect(value(before, "collection_exceptions")).toBe(1);
  expect(before.finance!.heldMinor).toBe(8000);
  const after = (await run(doctor, { through: "2026-06-16" })).snapshot;
  expect(value(after, "collection_exceptions")).toBe(0);
  expect(after.finance!.heldMinor).toBe(0);
});
it("computes arrangement deferrals and credit offsets within individual accounts without cross-patient netting", async () => {
  const { doctor } = await context(),
    a = await financialFixture(owner, doctor),
    b = await financialFixture(owner, doctor);
  await charges(owner, a);
  await charges(owner, b);
  await entry(owner, a, at("2026-06-14"), "PAYMENT", -20000, { method: "CASH" });
  await control(owner, b, at("2026-06-15", 15), "PAYMENT_ARRANGEMENT", "2026-06-15", 2000);
  const s = (await run(doctor)).snapshot;
  expect(
    s.finance!.evidence.some(
      (e) =>
        e.recordType === "COLLECTION_EVENT" &&
        e.installmentMinor === 2000 &&
        e.termsEffectiveAt === at("2026-06-15", 15).toISOString(),
    ),
  ).toBe(true);
  expect(s.finance).toMatchObject({
    creditMinor: 20000,
    eligibleMinor: 12000,
    creditOffsetMinor: 10000,
    requestedMinor: 2000,
    deferredMinor: 8000,
  });
});
it("preserves historical balance and export bytes after later receipts, allocations and control changes", async () => {
  const { doctor, f } = await base(),
    r = await run(doctor),
    before = await reportCsv(doctor, r.id, "financial"),
    daily = await reportCsv(doctor, r.id, "daily");
  await entry(owner, f, at("2026-06-16"), "PAYMENT", -1000, { method: "CHECK" });
  expect(await reportCsv(doctor, r.id, "financial")).toBe(before);
  expect(await reportCsv(doctor, r.id, "daily")).toBe(daily);
  expect((await reportingWorkspace(doctor, { run: r.id })).selected!.finance!.closingMinor).toBe(
    13000,
  );
});
it("exports exact minor units, decimal values, correction links and provenance with no private notes", async () => {
  const { doctor } = await base(),
    r = await run(doctor),
    sources = csv(await reportCsv(doctor, r.id, "sources")),
    summary = csv(await reportCsv(doctor, r.id, "summary")),
    evidence = csv(await reportCsv(doctor, r.id, "financial"));
  expect(summary.find((r) => r.metric_id === "financial.patient_balance")).toMatchObject({
    value: "8000",
    unit: "USD_MINOR",
    value_decimal: "80.00",
    currency: "USD",
  });
  expect(summary.find((r) => r.metric_id === "financial.adjustments")?.value_decimal).toBe(
    "-30.00",
  );
  expect(sources.some((r) => r.provenance === "PORTAL_SANDBOX")).toBe(true);
  expect(evidence.some((r) => r.record_type === "ALLOCATION")).toBe(true);
  expect(evidence.some((r) => r.record_type === "COLLECTION_EVENT")).toBe(true);
  expect(evidence.find((r) => r.record_type === "COLLECTION_EVENT")?.amount_minor).toBe("");
  expect(JSON.stringify(evidence)).not.toContain("Private");
  expect(
    csv(await reportCsv(doctor, r.id, "daily")).every(
      (r) => r.bank_settlement === "UNAVAILABLE" && r.differenceMinor === "0",
    ),
  ).toBe(true);
});
it("keeps technician access, ownership and practice boundaries on financial generation and exports", async () => {
  const { doctor, front, tech } = await base(),
    r = await run(doctor);
  expect((await reportingWorkspace(tech)).definitions.some((d) => d.domain === "Financial")).toBe(
    false,
  );
  await expect(run(tech)).rejects.toThrow("current role");
  await expect(reportCsv(front, r.id, "daily")).rejects.toThrow("unavailable");
  const other = await context();
  await expect(reportCsv(other.doctor, r.id, "financial")).rejects.toThrow("unavailable");
  await owner.membership.update({
    where: { userId_practiceId: { userId: doctor.userId, practiceId: doctor.practiceId } },
    data: { roles: ["TECHNICIAN"] },
  });
  await expect(reportCsv({ ...doctor, roles: ["TECHNICIAN"] }, r.id, "financial")).rejects.toThrow(
    "current role",
  );
});
it("rejects unsupported dimensions, future financial cutoffs and unknown payment provenance instead of fabricating totals", async () => {
  const { doctor } = await context();
  await expect(run(doctor, { through: "9998-01-01", from: "9998-01-01" })).rejects.toThrow(
    "future",
  );
  await expect(run(doctor, { provider: doctor.userId })).rejects.toThrow("does not support");
  const f = await financialFixture(owner, doctor);
  await entry(owner, f, at("2026-06-14"), "PAYMENT", -1000, { method: "UNKNOWN" });
  await expect(run(doctor)).rejects.toThrow("provenance is unknown");
  expect(await owner.reportRun.count({ where: { practiceId: doctor.practiceId } })).toBe(0);
});
it("rejects broken financial allocation integrity and does not save any part of a mixed report", async () => {
  const { doctor } = await context(),
    f = await financialFixture(owner, doctor);
  await charges(owner, f);
  const p = await entry(owner, f, at("2026-06-14"), "PAYMENT", -1000, { method: "CASH" });
  await allocate(owner, f, p.id, 2000, at("2026-06-15"));
  await expect(
    run(doctor, { metrics: ["appointments.starts", "financial.patient_balance"] }),
  ).rejects.toThrow("integrity");
  expect(await owner.reportRun.count({ where: { practiceId: doctor.practiceId } })).toBe(0);
});
it("rejects an allocation correction linked to the wrong payment even when account-wide arithmetic still balances", async () => {
  const { doctor } = await context(),
    f = await financialFixture(owner, doctor);
  await charges(owner, f);
  const a = await entry(owner, f, at("2026-06-14", 8), "PAYMENT", -2000, { method: "CASH" }),
    b = await entry(owner, f, at("2026-06-14", 9), "PAYMENT", -2000, {
      method: "PORTAL_SANDBOX",
      receiptSnapshot: { environment: "SANDBOX" },
    }),
    original = await allocate(owner, f, a.id, 1000, at("2026-06-14", 10));
  await allocate(owner, f, b.id, -1000, at("2026-06-15"), original.id);
  await expect(run(doctor)).rejects.toThrow("Allocation reversal source");
  expect(await owner.reportRun.count({ where: { practiceId: doctor.practiceId } })).toBe(0);
});
it("paginates daily reconciliation independently and exports the complete interval", async () => {
  const { doctor } = await base(),
    r = await run(doctor, { from: "2026-05-01", through: "2026-06-15" }),
    w = await reportingWorkspace(doctor, { run: r.id, dayPage: "2", sourcePage: "2" });
  expect(w.selected!.finance!.dailyTotal).toBe(46);
  expect(w.selected!.finance!.daily).toHaveLength(20);
  expect(w.selected!.finance!.dailyPage).toBe(2);
  expect(csv(await reportCsv(doctor, r.id, "daily"))).toHaveLength(46);
  expect(w.sourcePage).toBe(2);
});
it("retains version-1 report formats and refuses financial exports when no financial evidence was captured", async () => {
  const { doctor } = await context(),
    r = await run(doctor, { metrics: ["appointments.starts"] });
  await expect(reportCsv(doctor, r.id, "financial")).rejects.toThrow("unavailable");
  const stored = await owner.reportRun.findUniqueOrThrow({ where: { id: r.id } }),
    oldSnapshot = { ...r.snapshot, schemaVersion: 1 };
  const legacy = await owner.reportRun.create({
    data: {
      ...stored,
      id: randomUUID(),
      operationKey: randomUUID(),
      snapshot: oldSnapshot as unknown as Prisma.InputJsonValue,
      filters: stored.filters as Prisma.InputJsonValue,
    },
  });
  const source = csv(await reportCsv(doctor, legacy.id, "sources"));
  expect(source).toHaveLength(0);
  expect((await reportCsv(doctor, legacy.id, "summary")).split("\r\n")[0]).not.toContain(
    "value_decimal",
  );
});
it("honors exact DST-day cutoff boundaries with fractional-dollar amounts in integer cents", async () => {
  const { doctor } = await context(),
    f = await financialFixture(owner, doctor, "2026-03-08");
  await charges(owner, f, at("2026-03-07"));
  const { clinicWindow } = await import("../src/lib/reporting/contract"),
    w = clinicWindow("2026-03-08", "2026-03-08", doctor.timezone);
  await entry(owner, f, new Date(w.start), "PAYMENT", -29, { method: "CASH" });
  await entry(owner, f, new Date(w.endExclusive), "PAYMENT", -11, { method: "CASH" });
  const s = (await run(doctor, { from: "2026-03-08", through: "2026-03-08" })).snapshot;
  expect(value(s, "recorded_payments")).toBe(29);
  expect(value(s, "net_balance")).toBe(29971);
  expect(s.finance!.daily[0]).toMatchObject({ manualReceiptsMinor: 29, differenceMinor: 0 });
});
it("matches the live billing account after an actual received-payment workflow while preserving the earlier cutoff", async () => {
  const { doctor, f } = await base(),
    b = await import("../src/lib/billing/service"),
    before = await b.billingAccount(doctor, f.patientId),
    today = (await import("../src/lib/format")).todayKey(doctor.timezone);
  expect(before.totals).toMatchObject({
    patientMinor: 8000,
    insuranceMinor: 6000,
    creditMinor: 1000,
    netMinor: 13000,
  });
  await b.recordPayment(doctor, {
    patientId: f.patientId,
    invoiceId: f.invoiceId,
    accountVersion: before.patient.billingVersion,
    operationKey: randomUUID(),
    amount: "10.00",
    method: "CASH",
    reference: "",
    note: "Synthetic actual service test",
    received: true,
  });
  const live = await b.billingAccount(doctor, f.patientId),
    current = (await run(doctor, { from: today, through: today })).snapshot;
  expect(current.finance).toMatchObject({
    patientMinor: live.totals.patientMinor,
    insuranceMinor: live.totals.insuranceMinor,
    creditMinor: live.totals.creditMinor,
    closingMinor: live.totals.netMinor,
  });
  expect(value((await run(doctor)).snapshot, "net_balance")).toBe(13000);
});
it("rejects unsupported portal provenance and oversized financial history without saving a partial result", async () => {
  const a = await context(),
    f = await financialFixture(owner, a.doctor);
  await entry(owner, f, at("2026-06-14"), "PAYMENT", -100, {
    method: "PORTAL_SANDBOX",
    receiptSnapshot: { environment: "UNKNOWN" },
  });
  await expect(run(a.doctor)).rejects.toThrow("Portal payment provenance");
  const b = await context(),
    g = await financialFixture(owner, b.doctor),
    op = await (await import("./helpers/financial-fixture")).operation(owner, g, at("2026-06-14"));
  await owner.billingEntry.createMany({
    data: Array.from({ length: 5001 }, () => ({
      practiceId: b.doctor.practiceId,
      patientId: g.patientId,
      operationId: op.id,
      kind: "PAYMENT",
      amountMinor: -1,
      method: "CASH",
      description: "Synthetic source limit",
      actorId: b.doctor.userId,
      actorName: b.doctor.name,
      createdAt: at("2026-06-14"),
    })),
  });
  await expect(run(b.doctor)).rejects.toThrow("5,000 source");
  expect(await owner.reportRun.count({ where: { practiceId: b.doctor.practiceId } })).toBe(0);
});
