import { beforeAll, afterAll, it, expect } from "vitest";
import { randomUUID, createHash } from "node:crypto";
import { unzipSync, strFromU8 } from "fflate";
import { parse } from "csv-parse/sync";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import type { Context } from "../src/lib/auth";
import {
  initializeAccounting,
  previewAccounting,
  postAccounting,
  saveAccountingAccount,
  accountingWorkspace,
  access,
} from "../src/lib/accounting/service";
import {
  createAccountingPeriod,
  previewAccountingPeriod,
  captureAccountingPeriod,
  reopenAccountingPeriod,
} from "../src/lib/accounting/period-service";
import { exportAccountingPeriod } from "../src/lib/accounting/period-export";
import { accountingPeriodsWorkspace } from "../src/lib/accounting/period-workspace";
import {
  previewStatement,
  importStatement,
  previewStatementMatch,
  saveStatementMatch,
  unmatchStatement,
} from "../src/lib/accounting/statement-service";
import { financialFixture, charges, entry, operation, at } from "./helpers/financial-fixture";
import { shiftDay } from "../src/lib/scheduling/calendar";
import { todayKey } from "../src/lib/format";
const owner = makeClient(process.env.DIRECT_DATABASE_URL),
  tag = randomUUID(),
  userId = "period-admin-" + tag,
  frontId = "period-front-" + tag;
const review = () => ({
  operationKey: randomUUID(),
  reason: "Synthetic reviewed period evidence",
  reviewed: true,
});
beforeAll(async () => {
  for (const id of [userId, frontId])
    await owner.user.create({
      data: { id, name: "Synthetic operator", email: id + "@example.test", passwordHash: "unused" },
    });
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
async function fixture(posted = true, day = "2026-06-15") {
  const practice = await owner.practice.create({
    data: {
      id: "period-" + randomUUID(),
      name: "Synthetic period",
      address: "Synthetic",
      timezone: "America/Boise",
    },
  });
  for (const [id, roles] of [
    [userId, ["ADMIN"]],
    [frontId, ["FRONT_DESK"]],
  ] as const)
    await owner.membership.create({
      data: { practiceId: practice.id, userId: id, roles: [...roles] },
    });
  const ctx: Context = {
    userId,
    name: "Synthetic operator",
    email: userId + "@example.test",
    practiceId: practice.id,
    practiceName: practice.name,
    address: practice.address,
    timezone: practice.timezone,
    roles: ["ADMIN"],
  };
  await initializeAccounting(ctx, review());
  const f = await financialFixture(owner, ctx, day),
    c = await charges(owner, f, at(f.day));
  const post = async (id: string) => {
    const d = { sourceKind: "BILLING_OPERATION", sourceId: id },
      p = await previewAccounting(ctx, d);
    return postAccounting(ctx, { ...d, ...review(), previewFingerprint: p.fingerprint });
  };
  if (posted) {
    await post(c.p.operationId);
    await post(c.i.operationId);
  }
  const period = await createAccountingPeriod(ctx, {
    ...review(),
    name: "June synthetic",
    from: f.day,
    through: f.day,
  });
  return {
    ctx,
    f,
    c,
    post,
    periodId: period.id,
    front: { ...ctx, userId: frontId, roles: ["FRONT_DESK"] } as Context,
  };
}
type F = Awaited<ReturnType<typeof fixture>>;
async function capture(f: F, kind = "CLOSE", version = 1, extra = {}) {
  const p = await previewAccountingPeriod(f.ctx, { periodId: f.periodId, version });
  const d = {
    ...review(),
    periodId: f.periodId,
    version,
    kind,
    previewFingerprint: p.fingerprint,
    acknowledgedExceptionKeys: p.waivableItems.map((e) => e.key),
    ...extra,
  };
  return { ...(await captureAccountingPeriod(f.ctx, d)), p, d };
}
async function bank(f: F, day = f.f.day) {
  const w = await accountingWorkspace(f.ctx),
    d = {
      accountId: w.accounts.find((a) => a.code === "1010")!.id,
      reference: "Synthetic statement",
      from: day,
      through: day,
      opening: "0.00",
      closing: "10.00",
      csv: `transaction_id,date,description,amount\nTX-${randomUUID()},${day},Deposit,10.00`,
    },
    p = await previewStatement(f.ctx, d),
    r = await importStatement(f.ctx, { ...d, ...review(), previewFingerprint: p.fingerprint });
  return {
    d,
    line: await owner.accountingStatementLine.findFirstOrThrow({ where: { statementId: r.id } }),
  };
}
it("creates fixed nonoverlapping periods with attributed history and retry-safe creation", async () => {
  const f = await fixture();
  await expect(
    createAccountingPeriod(f.ctx, {
      ...review(),
      name: "Overlap",
      from: f.f.day,
      through: f.f.day,
    }),
  ).rejects.toThrow(/overlap/);
  const w = await accountingPeriodsWorkspace(f.ctx, { period: f.periodId });
  expect(w.selected?.events[0].kind).toBe("CREATE");
  await expect(
    owner.accountingPeriod.update({ where: { id: f.periodId }, data: { name: "Changed" } }),
  ).rejects.toThrow(/identity/);
});
it("blocks closing unposted sources while preserving an explicitly open snapshot", async () => {
  const f = await fixture(false),
    p = await previewAccountingPeriod(f.ctx, { periodId: f.periodId, version: 1 });
  expect(p.blockers.some((e) => e.code === "UNPOSTED_SOURCE")).toBe(true);
  await expect(capture(f)).rejects.toThrow(/blockers/);
  const s = await capture(f, "SNAPSHOT");
  const r = await exportAccountingPeriod(f.ctx, s.id, "summary");
  expect(strFromU8(r.bytes)).toContain("OPEN_SNAPSHOT");
});
it("closes balanced evidence, preserves opening/activity equations and retries the same close", async () => {
  const f = await fixture(),
    c = await capture(f);
  expect(c.p.blockers).toHaveLength(0);
  expect(c.p.totals).toEqual({
    openingMinor: 0,
    debitMinor: 30000,
    creditMinor: 30000,
    closingMinor: 0,
  });
  expect(await captureAccountingPeriod(f.ctx, c.d)).toEqual({ id: c.id });
  const w = await accountingPeriodsWorkspace(f.ctx, { period: f.periodId });
  expect(w.selected?.state).toBe("CLOSED");
  expect(w.selected?.version).toBe(2);
  for (const a of c.p.accounts)
    expect(a.openingMinor + a.debitMinor - a.creditMinor).toBe(a.closingMinor);
});
it("requires each timing item acknowledged without hiding it", async () => {
  const f = await fixture(),
    r = await entry(owner, f.f, at(f.f.day, 14), "PAYMENT", -1000, { method: "CASH" });
  await f.post(r.operationId);
  const p = await previewAccountingPeriod(f.ctx, { periodId: f.periodId, version: 1 });
  expect(p.waivableItems.some((e) => e.code === "UNMATCHED_RECEIPT")).toBe(true);
  await expect(capture(f, "CLOSE", 1, { acknowledgedExceptionKeys: [] })).rejects.toThrow(
    /acknowledge/,
  );
  const c = await capture(f);
  expect(strFromU8((await exportAccountingPeriod(f.ctx, c.id, "exceptions")).bytes)).toContain(
    "UNMATCHED_RECEIPT",
  );
});
it("rejects stale evidence after a configuration change and old period versions", async () => {
  const f = await fixture(),
    p = await previewAccountingPeriod(f.ctx, { periodId: f.periodId, version: 1 }),
    w = await accountingWorkspace(f.ctx),
    a = w.accounts[0];
  await saveAccountingAccount(f.ctx, {
    ...review(),
    id: a.id,
    version: a.version,
    code: a.code,
    name: "Renamed account",
    kind: a.kind,
    active: a.active,
  });
  await expect(
    captureAccountingPeriod(f.ctx, {
      ...review(),
      periodId: f.periodId,
      version: 1,
      kind: "CLOSE",
      previewFingerprint: p.fingerprint,
      acknowledgedExceptionKeys: p.waivableItems.map((e) => e.key),
    }),
  ).rejects.toThrow(/changed/);
  await capture(f);
  await expect(
    previewAccountingPeriod(f.ctx, { periodId: f.periodId, version: 1 }),
  ).rejects.toThrow(/state changed/);
});
it("protects closed dates at database source boundaries and disallows late components", async () => {
  const f = await fixture();
  await capture(f);
  await expect(operation(owner, f.f, at(f.f.day))).rejects.toThrow(/closed/);
  await expect(
    owner.billingEntry.create({
      data: {
        practiceId: f.ctx.practiceId,
        patientId: f.f.patientId,
        operationId: f.c.p.operationId,
        kind: "PAYMENT",
        amountMinor: -100,
        description: "Late component",
        actorId: userId,
        actorName: f.ctx.name,
      },
    }),
  ).rejects.toThrow(/closed/);
  const next = await operation(owner, f.f, new Date());
  expect(next.id).toBeTruthy();
});
it("exposes only minimal lock metadata to non-accounting and portal writers", async () => {
  const f = await fixture();
  await capture(f);
  await inPractice(f.ctx.practiceId, async (tx) => {
    expect(await tx.accountingPeriod.findMany()).toHaveLength(0);
    expect(await tx.accountingPeriodEvent.findMany()).toHaveLength(0);
    expect(await tx.accountingPeriodLock.count()).toBe(1);
    await tx.$executeRaw`SELECT set_config('app.portal_patient_id',${f.f.patientId},true)`;
    expect(await tx.accountingPeriodLock.count()).toBe(1);
    expect(await tx.accountingPeriodEvent.count()).toBe(0);
  });
  await expect(
    previewAccountingPeriod(f.front, { periodId: f.periodId, version: 2 }),
  ).rejects.toThrow();
});
it("rejects foreign captures, stale membership and cross-practice lock visibility", async () => {
  const f = await fixture(),
    other = await fixture(),
    c = await capture(f);
  await expect(exportAccountingPeriod(other.ctx, c.id, "bundle")).rejects.toThrow(/unavailable/);
  await inPractice(other.ctx.practiceId, async (tx) =>
    expect(await tx.accountingPeriodLock.count()).toBe(0),
  );
  await owner.membership.update({
    where: { userId_practiceId: { practiceId: f.ctx.practiceId, userId } },
    data: { active: false },
  });
  await expect(exportAccountingPeriod(f.ctx, c.id, "bundle")).rejects.toThrow();
});
it("reopening allows reviewed backfill and preserves the old ZIP bytes after reclose", async () => {
  const f = await fixture(),
    c = await capture(f),
    before = await exportAccountingPeriod(f.ctx, c.id, "bundle");
  await reopenAccountingPeriod(f.ctx, { ...review(), periodId: f.periodId, version: 2 });
  const added = await entry(owner, f.f, at(f.f.day, 15), "ADJUSTMENT", -100, {
    invoiceId: f.f.invoiceId,
    responsibility: "PATIENT",
  });
  await f.post(added.operationId);
  const newer = await capture(f, "CLOSE", 3);
  expect(newer.id).not.toBe(c.id);
  expect((await exportAccountingPeriod(f.ctx, c.id, "bundle")).bytes).toEqual(before.bytes);
  expect((await accountingPeriodsWorkspace(f.ctx, { period: f.periodId })).selected?.version).toBe(
    4,
  );
});
it("exports complete deterministic CSVs and a verified checksum manifest", async () => {
  const f = await fixture(),
    c = await capture(f),
    bundle = await exportAccountingPeriod(f.ctx, c.id, "bundle"),
    files = unzipSync(bundle.bytes),
    m = JSON.parse(strFromU8(files["manifest.json"]));
  expect(Object.keys(files)).toHaveLength(7);
  for (const [name, e] of Object.entries(m.files) as [
    string,
    { sha256: string; bytes: number },
  ][]) {
    expect(createHash("sha256").update(files[name]).digest("hex")).toBe(e.sha256);
    expect(files[name].length).toBe(e.bytes);
  }
  const rows = parse(strFromU8(files["trial-balance.csv"]), { columns: true }) as Record<
    string,
    string
  >[];
  expect(
    rows.reduce((n: number, r: Record<string, string>) => n + Number(r.activity_debit_minor), 0),
  ).toBe(30000);
  expect(
    rows.reduce((n: number, r: Record<string, string>) => n + Number(r.activity_credit_minor), 0),
  ).toBe(30000);
  expect((await exportAccountingPeriod(f.ctx, c.id, "bundle")).bytes).toEqual(bundle.bytes);
});
it("prevents edits to bank evidence and matches dated inside a closed period", async () => {
  const f = await fixture(),
    r = await entry(owner, f.f, at(f.f.day, 14), "PAYMENT", -1000, { method: "CASH" }),
    j = await f.post(r.operationId),
    b = await bank(f),
    leg = await owner.accountingJournalLine.findFirstOrThrow({
      where: { journalId: j.id, debitMinor: { gt: 0n } },
    }),
    d = { lineId: b.line.id, version: 0, journalLineIds: [leg.id] },
    p = await previewStatementMatch(f.ctx, d);
  await saveStatementMatch(f.ctx, { ...d, ...review(), previewFingerprint: p.fingerprint });
  await capture(f);
  await expect(
    unmatchStatement(f.ctx, { ...review(), lineId: b.line.id, version: 1 }),
  ).rejects.toThrow(/closed/);
  await expect(previewStatement(f.ctx, b.d)).rejects.toThrow(/closed/);
  await expect(
    owner.accountingStatementLine.create({
      data: { ...b.line, id: randomUUID(), transactionId: randomUUID() },
    }),
  ).rejects.toThrow(/closed/);
});
it("allows later settlement evidence for a receipt from a closed period", async () => {
  const f = await fixture(true, shiftDay(todayKey("America/Boise"), -1)),
    r = await entry(owner, f.f, at(f.f.day, 14), "PAYMENT", -1000, { method: "CASH" }),
    j = await f.post(r.operationId);
  await capture(f);
  const b = await bank(f, todayKey(f.ctx.timezone)),
    leg = await owner.accountingJournalLine.findFirstOrThrow({
      where: { journalId: j.id, debitMinor: { gt: 0n } },
    }),
    d = { lineId: b.line.id, version: 0, journalLineIds: [leg.id] };
  const p = await previewStatementMatch(f.ctx, d);
  expect(
    (await saveStatementMatch(f.ctx, { ...d, ...review(), previewFingerprint: p.fingerprint })).id,
  ).toBeTruthy();
});
it("rejects silent state transitions, lock deletion and capture mutation", async () => {
  const f = await fixture();
  await expect(
    owner.accountingPeriod.update({
      where: { id: f.periodId },
      data: { state: "CLOSED", version: 2 },
    }),
  ).rejects.toThrow(/history/);
  const c = await capture(f);
  await expect(
    owner.accountingPeriodLock.delete({ where: { periodId: f.periodId } }),
  ).rejects.toThrow(/cannot be removed/);
  await expect(
    owner.accountingPeriodEvent.update({ where: { id: c.id }, data: { reason: "Rewrite" } }),
  ).rejects.toThrow();
});
it("does not close today and refuses a changed clinic timezone", async () => {
  const f = await fixture(),
    today = todayKey(f.ctx.timezone),
    p = await createAccountingPeriod(f.ctx, {
      ...review(),
      name: "Current day",
      from: today,
      through: today,
    }),
    preview = await previewAccountingPeriod(f.ctx, { periodId: p.id, version: 1 });
  expect(preview.blockers.some((e) => e.code === "PERIOD_ELAPSED")).toBe(true);
  await expect(
    previewAccountingPeriod({ ...f.ctx, timezone: "UTC" }, { periodId: f.periodId, version: 1 }),
  ).rejects.toThrow(/timezone/);
});

it("posts a current-day source correction to a closed original without rewriting its capture", async () => {
  const f = await fixture(),
    c = await capture(f),
    before = await exportAccountingPeriod(f.ctx, c.id, "bundle"),
    billing = await import("../src/lib/billing/service"),
    account = await billing.billingAccount(f.ctx, f.f.patientId),
    invoice = await owner.billingInvoice.findUniqueOrThrow({ where: { id: f.f.invoiceId } }),
    operationKey = randomUUID();
  await billing.voidInvoice(f.ctx, {
    operationKey,
    patientId: f.f.patientId,
    accountVersion: account.patient.billingVersion,
    invoiceId: invoice.id,
    version: invoice.version,
    reason: "Synthetic correction after close",
  });
  const op = await owner.billingOperation.findUniqueOrThrow({
    where: { practiceId_operationKey: { practiceId: f.ctx.practiceId, operationKey } },
  });
  const result = await f.post(op.id);
  const w = await accountingPeriodsWorkspace(f.ctx, { period: f.periodId, capture: c.id });
  expect(w.selected?.capture?.laterCorrections.map((j) => j.id)).toContain(result.id);
  expect((await exportAccountingPeriod(f.ctx, c.id, "bundle")).bytes).toEqual(before.bytes);
});
it("freezes prior journal history as opening balances and current lines as activity", async () => {
  const f = await fixture(),
    opening = await entry(owner, f.f, at("2026-06-14"), "ADJUSTMENT", -1000, {
      invoiceId: f.f.invoiceId,
      responsibility: "PATIENT",
    });
  await f.post(opening.operationId);
  const c = await capture(f),
    receivable = c.p.accounts.find((a) => a.code === "1100")!;
  expect(receivable.openingMinor).toBe(-1000);
  expect(receivable.debitMinor).toBe(10000);
  expect(receivable.closingMinor).toBe(9000);
  const csv = strFromU8((await exportAccountingPeriod(f.ctx, c.id, "journals")).bytes);
  expect(csv).toContain('"OPENING"');
  expect(csv).toContain('"ACTIVITY"');
});
it("serializes competing close requests and preserves exactly one transition", async () => {
  const f = await fixture(),
    p = await previewAccountingPeriod(f.ctx, { periodId: f.periodId, version: 1 }),
    d = {
      periodId: f.periodId,
      version: 1,
      kind: "CLOSE",
      previewFingerprint: p.fingerprint,
      acknowledgedExceptionKeys: p.waivableItems.map((e) => e.key),
    };
  const results = await Promise.allSettled([
    captureAccountingPeriod(f.ctx, { ...d, ...review() }),
    captureAccountingPeriod(f.ctx, { ...d, ...review() }),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(
    await owner.accountingPeriodEvent.count({ where: { periodId: f.periodId, kind: "CLOSE" } }),
  ).toBe(1);
});
it("enforces the fixed clinic-timezone instant boundary for backdated source writes", async () => {
  const f = await fixture();
  await capture(f);
  // June 15 in Boise runs from 06:00 UTC to June 16 at 06:00 UTC.
  await expect(operation(owner, f.f, new Date("2026-06-15T05:59:59Z"))).resolves.toBeTruthy();
  await expect(operation(owner, f.f, new Date("2026-06-15T06:00:00Z"))).rejects.toThrow(/closed/);
  await expect(operation(owner, f.f, new Date("2026-06-16T05:59:59Z"))).rejects.toThrow(/closed/);
  await expect(operation(owner, f.f, new Date("2026-06-16T06:00:00Z"))).resolves.toBeTruthy();
});
