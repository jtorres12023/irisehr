import { beforeAll, afterAll, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { parse } from "csv-parse/sync";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import type { Context } from "../src/lib/auth";
import {
  initializeAccounting,
  accountingWorkspace,
  previewAccounting,
  postAccounting,
  saveAccountingAccount,
} from "../src/lib/accounting/service";
import {
  previewReconciliation,
  saveReconciliation,
  reviewReconciliationException,
  reconciliationCsv,
} from "../src/lib/accounting/reconciliation-service";
import {
  previewStatement,
  importStatement,
  previewStatementMatch,
  saveStatementMatch,
  unmatchStatement,
} from "../src/lib/accounting/statement-service";
import { reconciliationWorkspace } from "../src/lib/accounting/reconciliation-workspace";
import { parseStatement, signedMoney } from "../src/lib/accounting/reconciliation-contract";
import {
  financialFixture,
  charges,
  entry,
  allocate,
  at,
  remittancePosting,
} from "./helpers/financial-fixture";
import { shiftDay } from "../src/lib/scheduling/calendar";
const owner = makeClient(process.env.DIRECT_DATABASE_URL),
  tag = randomUUID();
const review = () => ({
  operationKey: randomUUID(),
  reason: "Synthetic reviewed reconciliation",
  reviewed: true,
});
beforeAll(async () => {
  for (const k of ["admin", "front", "tech"])
    await owner.user.create({
      data: {
        id: `recon-${k}-${tag}`,
        name: "Synthetic operator",
        email: `recon-${k}-${tag}@example.test`,
        passwordHash: "unused",
      },
    });
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
async function fixture(setup = true) {
  const p = await owner.practice.create({
      data: {
        id: "recon-" + randomUUID(),
        name: "Synthetic reconciliation",
        address: "Synthetic",
        timezone: "America/Boise",
      },
    }),
    ctx = {} as Record<"admin" | "front" | "tech", Context>;
  for (const [k, roles] of [
    ["admin", ["ADMIN"]],
    ["front", ["FRONT_DESK"]],
    ["tech", ["TECHNICIAN"]],
  ] as const) {
    const userId = `recon-${k}-${tag}`;
    await owner.membership.create({ data: { practiceId: p.id, userId, roles: [...roles] } });
    ctx[k] = {
      userId,
      roles: [...roles],
      name: "Synthetic operator",
      email: userId + "@example.test",
      practiceId: p.id,
      practiceName: p.name,
      address: p.address,
      timezone: p.timezone,
    };
  }
  if (setup) await initializeAccounting(ctx.admin, review());
  const f = await financialFixture(owner, ctx.admin);
  return { ...ctx, f, day: f.day };
}
type F = Awaited<ReturnType<typeof fixture>>;
async function post(f: F, opId: string) {
  const input = { sourceKind: "BILLING_OPERATION", sourceId: opId },
    p = await previewAccounting(f.admin, input);
  return postAccounting(f.admin, { ...input, ...review(), previewFingerprint: p.fingerprint });
}
async function payment(f: F, amount = 10000, method = "CASH") {
  return entry(owner, f.f, at(f.day), "PAYMENT", -amount, {
    method,
    ...(method === "PORTAL_SANDBOX" ? { receiptSnapshot: { environment: "SANDBOX" } } : {}),
  });
}
async function capture(f: F, extra = {}) {
  const input = { from: f.day, through: f.day, kind: "DAY_CHECK", ...extra },
    p = await previewReconciliation(f.admin, input),
    r = await saveReconciliation(f.admin, {
      ...input,
      ...review(),
      previewFingerprint: p.fingerprint,
    });
  return { ...r, p };
}
async function bankBody(f: F, amount = "100.00", extra = {}) {
  const w = await accountingWorkspace(f.admin);
  return {
    accountId: w.accounts.find((a) => a.code === "1010")!.id,
    reference: "Statement " + randomUUID(),
    from: f.day,
    through: f.day,
    opening: "0.00",
    closing: amount,
    csv: `transaction_id,date,description,amount\nBANK-${randomUUID()},${f.day},Synthetic deposit,${amount}`,
    ...extra,
  };
}
async function statement(f: F, amount = "100.00", extra = {}) {
  const d = await bankBody(f, amount, extra),
    p = await previewStatement(f.admin, d),
    r = await importStatement(f.admin, { ...d, ...review(), previewFingerprint: p.fingerprint }),
    line = await owner.accountingStatementLine.findFirstOrThrow({ where: { statementId: r.id } });
  return { ...r, d, p, line };
}
async function receiptLeg(f: F, journalId: string) {
  return owner.accountingJournalLine.findFirstOrThrow({
    where: { practiceId: f.admin.practiceId, journalId, debitMinor: { gt: 0n } },
  });
}
async function match(f: F, lineId: string, ids: string[], version = 0) {
  const d = { lineId, journalLineIds: ids, version },
    p = await previewStatementMatch(f.admin, d);
  return saveStatementMatch(f.admin, { ...d, ...review(), previewFingerprint: p.fingerprint });
}
it("parses strict signed decimals and quoted CSV without floating-point currency or silent column guessing", () => {
  expect(signedMoney("-12.34")).toBe(-1234);
  expect(signedMoney("0.01")).toBe(1);
  for (const v of ["1e3", "1,000.00", "$1.00", "1.005", "+1.00", "NaN"])
    expect(() => signedMoney(v)).toThrow();
  const p = parseStatement({
    accountId: "demo",
    reference: "Synthetic",
    from: "2026-06-15",
    through: "2026-06-15",
    opening: "-10.00",
    closing: "90.00",
    csv: '\ufefftransaction_id,date,description,amount\r\nA,2026-06-15,"Deposit, quoted",100.00\r\n',
  });
  expect(p.rows[0].description).toBe("Deposit, quoted");
  expect(p.changeMinor).toBe(10000);
});
it("rejects malformed, duplicate, zero, out-of-window, oversized and unbalanced statement data", async () => {
  const f = await fixture(),
    d = await bankBody(f);
  for (const extra of [
    { csv: "date,amount\n2026-06-15,100.00" },
    { closing: "99.00" },
    {
      csv: `transaction_id,date,description,amount\nA,${f.day},Deposit,50.00\nA,${f.day},Deposit,50.00`,
    },
    { csv: `transaction_id,date,description,amount\nA,${f.day},Zero,0.00`, closing: "0.00" },
    { csv: "transaction_id,date,description,amount\nA,2026-02-30,Invalid,100.00" },
    { csv: `transaction_id,date,description,amount\nA,2020-01-01,Outside,100.00` },
    { csv: "a".repeat(262145) },
  ])
    await expect(previewStatement(f.admin, { ...d, ...extra })).rejects.toThrow();
  expect((await reconciliationWorkspace(f.admin)).statementTotal).toBe(0);
});
it("requires explicit reviewed import and deduplicates unchanged concurrent retries", async () => {
  const f = await fixture(),
    d = await bankBody(f),
    p = await previewStatement(f.admin, d),
    input = { ...d, ...review(), previewFingerprint: p.fingerprint };
  await expect(importStatement(f.admin, { ...input, reviewed: false })).rejects.toThrow();
  const r = await Promise.all([importStatement(f.admin, input), importStatement(f.admin, input)]);
  expect(r[0]).toEqual(r[1]);
  expect((await reconciliationWorkspace(f.admin)).statementTotal).toBe(1);
  await expect(importStatement(f.admin, { ...input, reason: "Changed request" })).rejects.toThrow(
    "request key",
  );
});
it("blocks overlapping statement transaction IDs and semantic duplicate imports under another reference", async () => {
  const f = await fixture(),
    s = await statement(f);
  await expect(
    previewStatement(f.admin, { ...s.d, reference: "Different reference" }),
  ).rejects.toThrow("already been imported");
  await expect(
    previewStatement(f.admin, { ...s.d, reference: "Different dates", from: shiftDay(f.day, -1) }),
  ).rejects.toThrow("already exists");
});
it("rejects stale statement previews after account changes and denies non-asset or cross-practice accounts", async () => {
  const f = await fixture(),
    other = await fixture(),
    d = await bankBody(f),
    p = await previewStatement(f.admin, d),
    w = await accountingWorkspace(f.admin),
    a = w.accounts.find((a) => a.id === d.accountId)!;
  await saveAccountingAccount(f.admin, { ...a, ...review(), name: "Renamed clearing" });
  await expect(
    importStatement(f.admin, { ...d, ...review(), previewFingerprint: p.fingerprint }),
  ).rejects.toThrow("changed after preview");
  await expect(
    previewStatement(f.admin, {
      ...d,
      accountId: w.accounts.find((a) => a.kind === "LIABILITY")!.id,
    }),
  ).rejects.toThrow("asset account");
  await expect(previewStatement(other.admin, d)).rejects.toThrow("this practice");
});
it("keeps unposted sources, recorded manual/portal/payer receipts, allocation and bank evidence distinct", async () => {
  const f = await fixture(),
    c = await charges(owner, f.f),
    manual = await payment(f, 4000),
    portal = await payment(f, 2000, "PORTAL_SANDBOX"),
    payer = await remittancePosting(owner, f.f, at(f.day));
  await entry(owner, f.f, at(f.day), "INSURANCE_PAYMENT", -8000, {
    invoiceId: f.f.invoiceId,
    responsibility: "INSURANCE_PENDING",
    remittancePostingId: payer.id,
  });
  await allocate(owner, f.f, manual.id, 3000, at(f.day, 13));
  const p = await previewReconciliation(f.admin, {
    from: f.day,
    through: f.day,
    kind: "DAY_CHECK",
  });
  expect(p.period).toMatchObject({
    manualMinor: 4000,
    portalMinor: 2000,
    payerMinor: 8000,
    allocationMinor: 3000,
    statementMatchedMinor: 0,
  });
  expect(p.bankEvidence).toBe("UNAVAILABLE");
  expect(p.sourceBalance).toMatchObject({
    patientMinor: 7000,
    insuranceMinor: 12000,
    creditMinor: 3000,
    netMinor: 16000,
  });
  expect(p.exceptions.some((e) => e.code === "UNPOSTED_SOURCE")).toBe(true);
  expect(p.differences?.netMinor).toBe(16000);
  expect(JSON.stringify(p)).not.toContain("Private financial description");
  await post(f, c.p.operationId);
  expect(
    (await previewReconciliation(f.admin, { from: f.day, through: f.day, kind: "DAY_CHECK" }))
      .journalEvidenceBalance.patientMinor,
  ).toBe(10000);
});
it("reconciles a fully posted source history and preserves old snapshots after new posting", async () => {
  const f = await fixture(),
    c = await charges(owner, f.f),
    before = await capture(f);
  await post(f, c.p.operationId);
  await post(f, c.i.operationId);
  const p = await previewReconciliation(f.admin, {
    from: f.day,
    through: f.day,
    kind: "DAY_CHECK",
  });
  expect(p.differences).toEqual({
    patientMinor: 0,
    insuranceMinor: 0,
    creditMinor: 0,
    netMinor: 0,
  });
  expect(p.sourceChecks.every((s) => s.state === "POSTED")).toBe(true);
  expect(p.status).toBe("NO_OPEN_ITEMS");
  const old = (await reconciliationWorkspace(f.admin, { run: before.id })).run!;
  expect(old.summary.differences?.netMinor).toBe(30000);
});
it("matches one statement deposit to multiple receipt-side lines and preserves their provenance", async () => {
  const f = await fixture(),
    a = await payment(f, 6000),
    b = await payment(f, 4000),
    j1 = await post(f, a.operationId),
    j2 = await post(f, b.operationId),
    l1 = await receiptLeg(f, j1.id),
    l2 = await receiptLeg(f, j2.id),
    s = await statement(f);
  await match(f, s.line.id, [l1.id, l2.id]);
  const w = await reconciliationWorkspace(f.admin, { statement: s.id, line: s.line.id });
  expect(w.statement?.selectedLine?.match).toMatchObject({ version: 1, active: true });
  const p = await previewReconciliation(f.admin, {
    from: f.day,
    through: f.day,
    kind: "DAY_CHECK",
  });
  expect(p.period.statementMatchedMinor).toBe(10000);
  expect(p.period.manualMinor).toBe(10000);
  expect(p.bankEvidence).toBe("MANUAL_IMPORTED_SYNTHETIC");
  expect(
    p.exceptions.some((e) => e.code === "UNMATCHED_STATEMENT" || e.code === "UNMATCHED_RECEIPT"),
  ).toBe(false);
});
it("rejects mismatches, duplicate legs, allocation/AR legs and another account's receipt lines", async () => {
  const f = await fixture(),
    e = await payment(f),
    j = await post(f, e.operationId),
    l = await receiptLeg(f, j.id),
    s = await statement(f, "99.00"),
    credit = await owner.accountingJournalLine.findFirstOrThrow({
      where: { journalId: j.id, creditMinor: { gt: 0n } },
    });
  await expect(
    previewStatementMatch(f.admin, { lineId: s.line.id, version: 0, journalLineIds: [l.id] }),
  ).rejects.toThrow("signed cents");
  await expect(
    previewStatementMatch(f.admin, { lineId: s.line.id, version: 0, journalLineIds: [l.id, l.id] }),
  ).rejects.toThrow("once");
  await expect(
    previewStatementMatch(f.admin, { lineId: s.line.id, version: 0, journalLineIds: [credit.id] }),
  ).rejects.toThrow("eligible");
});
it("reserves receipt lines once, rejects stale versions, and releases them only through reviewed unmatch history", async () => {
  const f = await fixture(),
    e = await payment(f),
    j = await post(f, e.operationId),
    l = await receiptLeg(f, j.id),
    s = await statement(f),
    s2 = await statement(f),
    d = { lineId: s.line.id, version: 0, journalLineIds: [l.id] },
    p = await previewStatementMatch(f.admin, d),
    input = { ...d, ...review(), previewFingerprint: p.fingerprint };
  const results = await Promise.all([
    saveStatementMatch(f.admin, input),
    saveStatementMatch(f.admin, input),
  ]);
  expect(results[0]).toEqual(results[1]);
  await expect(
    previewStatementMatch(f.admin, { lineId: s2.line.id, version: 0, journalLineIds: [l.id] }),
  ).rejects.toThrow("unmatched");
  await expect(
    unmatchStatement(f.admin, { ...review(), lineId: s.line.id, version: 2 }),
  ).rejects.toThrow("changed");
  await unmatchStatement(f.admin, { ...review(), lineId: s.line.id, version: 1 });
  expect(await owner.accountingBankMatchLeg.count({ where: { journalLineId: l.id } })).toBe(0);
  await match(f, s2.line.id, [l.id]);
  const ops = await owner.accountingOperation.findMany({
    where: { practiceId: f.admin.practiceId, kind: "STATEMENT_UNMATCHED" },
  });
  expect(ops).toHaveLength(1);
  expect(JSON.stringify(ops[0].snapshot)).toContain(l.id);
});
it("supports negative bank evidence only against a posted receipt correction, not ordinary AR credits", async () => {
  const f = await fixture(),
    e = await payment(f, 1000),
    j = await post(f, e.operationId),
    reversal = await entry(owner, f.f, at(f.day, 13), "REVERSAL", 1000, { reversesId: e.id }),
    r = await post(f, reversal.operationId),
    negative = await owner.accountingJournalLine.findFirstOrThrow({
      where: { journalId: r.id, creditMinor: { gt: 0n } },
    }),
    s = await statement(f, "-10.00");
  await match(f, s.line.id, [negative.id]);
  expect(
    (await reconciliationWorkspace(f.admin, { statement: s.id, line: s.line.id })).statement
      ?.selectedLine?.match?.active,
  ).toBe(true);
});
it("rejects a reviewed match after another user reserves the selected journal line", async () => {
  const f = await fixture(),
    e = await payment(f),
    j = await post(f, e.operationId),
    l = await receiptLeg(f, j.id),
    s1 = await statement(f),
    s2 = await statement(f),
    d = { lineId: s1.line.id, version: 0, journalLineIds: [l.id] },
    p = await previewStatementMatch(f.admin, d);
  await match(f, s2.line.id, [l.id]);
  await expect(
    saveStatementMatch(f.admin, { ...d, ...review(), previewFingerprint: p.fingerprint }),
  ).rejects.toThrow("unmatched");
});
it("requires fresh reconciliation review after source, match or configuration changes", async () => {
  const f = await fixture(),
    input = { from: f.day, through: f.day, kind: "DAY_CHECK" },
    p = await previewReconciliation(f.admin, input);
  await payment(f);
  await expect(
    saveReconciliation(f.admin, { ...input, ...review(), previewFingerprint: p.fingerprint }),
  ).rejects.toThrow("changed");
  expect((await reconciliationWorkspace(f.admin)).runTotal).toBe(0);
});
it("records assigned timing/follow-up reviews without clearing exceptions or rewriting saved evidence", async () => {
  const f = await fixture();
  await payment(f);
  const r = await capture(f),
    e = r.p.exceptions.find((e) => e.code === "UNPOSTED_SOURCE")!;
  await reviewReconciliationException(f.admin, {
    ...review(),
    runId: r.id,
    exceptionKey: e.key,
    evidenceFingerprint: e.evidenceFingerprint,
    assigneeId: f.admin.userId,
    dueOn: shiftDay(f.day, 2),
    disposition: "TIMING_ACKNOWLEDGED",
  });
  const old = (await reconciliationWorkspace(f.admin, { run: r.id })).run!;
  expect(old.exceptions.find((v) => v.key === e.key)?.latestReview?.disposition).toBe(
    "TIMING_ACKNOWLEDGED",
  );
  expect(old.summary.status).toBe("NEEDS_REVIEW");
  const next = await previewReconciliation(f.admin, {
    from: f.day,
    through: f.day,
    kind: "DAY_CHECK",
  });
  expect(next.exceptions.find((v) => v.key === e.key)?.review?.assigneeId).toBe(f.admin.userId);
  await expect(
    reviewReconciliationException(f.admin, {
      ...review(),
      runId: r.id,
      exceptionKey: e.key,
      evidenceFingerprint: e.evidenceFingerprint,
      assigneeId: f.front.userId,
      dueOn: f.day,
      disposition: "FOLLOW_UP",
    }),
  ).rejects.toThrow("active administrator");
});
it("preserves byte-stable complete exception exports with formula-safe review text", async () => {
  const f = await fixture();
  await payment(f);
  const r = await capture(f),
    before = await reconciliationCsv(f.admin, r.id);
  await payment(f, 2000);
  expect(await reconciliationCsv(f.admin, r.id)).toBe(before);
  const rows = parse(before, { columns: true }) as Record<string, string>[];
  expect(rows.length).toBe(r.p.exceptions.length);
  expect(rows[0].mode).toBe("SYNTHETIC_LOCAL");
  expect(before).not.toContain("Private");
  const evil = '=SUM(1,2)\n"Quoted"',
    e = r.p.exceptions.find((e) => e.code === "UNPOSTED_SOURCE")!;
  await owner.user.update({ where: { id: f.admin.userId }, data: { name: evil } });
  try {
    await reviewReconciliationException(f.admin, {
      ...review(),
      runId: r.id,
      exceptionKey: e.key,
      evidenceFingerprint: e.evidenceFingerprint,
      assigneeId: f.admin.userId,
      dueOn: f.day,
      disposition: "FOLLOW_UP",
    });
    const next = await capture(f),
      exported = parse(await reconciliationCsv(f.admin, next.id), { columns: true }) as Record<
        string,
        string
      >[];
    expect(exported.find((v) => v.exception_key === e.key)?.assignee).toBe("'" + evil);
    expect(await reconciliationCsv(f.admin, r.id)).toBe(before);
  } finally {
    await owner.user.update({
      where: { id: f.admin.userId },
      data: { name: "Synthetic operator" },
    });
  }
});
it("keeps accounts with unknown openings and physical receipt cost exceptions visible", async () => {
  const f = await fixture(),
    loc = await owner.location.create({
      data: { practiceId: f.admin.practiceId, name: "Synthetic", address: "Synthetic" },
    }),
    item = await owner.inventoryItem.create({
      data: {
        practiceId: f.admin.practiceId,
        sku: randomUUID().toUpperCase(),
        name: "Synthetic",
        category: "FRAMES",
        stockUnit: "frame",
        actorName: "Synthetic",
      },
    });
  await owner.inventoryStock.create({
    data: {
      practiceId: f.admin.practiceId,
      itemId: item.id,
      locationId: loc.id,
      actorName: "Synthetic",
    },
  });
  const p = await previewReconciliation(f.admin, {
    from: f.day,
    through: shiftDay(f.day, 1),
    kind: "RECONCILIATION",
  });
  // Stock was created after this historical cutoff, so it must not be fabricated into historical quantities.
  expect(p.exceptions.some((e) => e.code === "UNKNOWN_STOCK_OPENING")).toBe(false);
  const today = (await import("../src/lib/format")).todayKey(f.admin.timezone);
  const current = await previewReconciliation(f.admin, {
    from: today,
    through: today,
    kind: "DAY_CHECK",
  });
  expect(current.exceptions.some((e) => e.code === "UNKNOWN_STOCK_OPENING")).toBe(true);
});
it("denies non-admin and cross-practice statements, matching, snapshots and exports, including portal DB context", async () => {
  const f = await fixture(),
    other = await fixture(),
    s = await statement(f),
    r = await capture(f);
  for (const ctx of [f.front, f.tech]) {
    await expect(reconciliationWorkspace(ctx)).rejects.toThrow("role");
    await expect(previewStatement(ctx, s.d)).rejects.toThrow("role");
    await expect(reconciliationCsv(ctx, r.id)).rejects.toThrow("role");
  }
  await expect(reconciliationWorkspace(other.admin, { run: r.id })).rejects.toThrow("unavailable");
  await expect(reconciliationWorkspace(other.admin, { statement: s.id })).rejects.toThrow(
    "unavailable",
  );
  expect(await inPractice(f.admin.practiceId, (tx) => tx.accountingStatement.count())).toBe(0);
  expect(
    await inPractice(f.admin.practiceId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.accounting_user_id',${f.admin.userId},true)`;
      await tx.$executeRaw`SELECT set_config('app.portal_patient_id','synthetic',true)`;
      return tx.accountingReconciliation.count();
    }),
  ).toBe(0);
});
it("enforces immutable statements, rows and reconciliation snapshots and deferred direct match cents", async () => {
  const f = await fixture(),
    e = await payment(f),
    j = await post(f, e.operationId),
    l = await receiptLeg(f, j.id),
    s = await statement(f, "99.00"),
    r = await capture(f);
  await expect(
    owner.accountingStatement.update({ where: { id: s.id }, data: { reference: "Rewrite" } }),
  ).rejects.toThrow();
  await expect(
    owner.accountingStatementLine.update({ where: { id: s.line.id }, data: { amountMinor: 1n } }),
  ).rejects.toThrow();
  await expect(owner.accountingReconciliation.delete({ where: { id: r.id } })).rejects.toThrow();
  await expect(
    owner.$transaction(async (tx) => {
      const m = await tx.accountingBankMatch.create({
        data: { practiceId: f.admin.practiceId, lineId: s.line.id, actorName: "Synthetic" },
      });
      await tx.accountingBankMatchLeg.create({
        data: { practiceId: f.admin.practiceId, matchId: m.id, journalLineId: l.id },
      });
    }),
  ).rejects.toThrow("exact signed cents");
  expect(await owner.accountingBankMatch.count({ where: { practiceId: f.admin.practiceId } })).toBe(
    0,
  );
});
it("rejects incomplete statement inserts at the database commit boundary", async () => {
  const f = await fixture(),
    d = await bankBody(f);
  await expect(
    owner.accountingStatement.create({
      data: {
        practiceId: f.admin.practiceId,
        accountId: d.accountId,
        reference: "Incomplete",
        from: f.day,
        through: f.day,
        openingMinor: 0n,
        closingMinor: 100n,
        rowCount: 1,
        contentHash: "Synthetic",
        semanticHash: randomUUID(),
        reason: "Synthetic direct guard",
        actorId: f.admin.userId,
        actorName: f.admin.name,
      },
    }),
  ).rejects.toThrow("every row");
});
it("requires one-day daily checks and valid historical cutoffs rather than silently closing a period", async () => {
  const f = await fixture();
  await expect(
    previewReconciliation(f.admin, { from: f.day, through: shiftDay(f.day, 1), kind: "DAY_CHECK" }),
  ).rejects.toThrow("one clinic date");
  await expect(
    previewReconciliation(f.admin, {
      from: "2090-01-01",
      through: "2090-01-01",
      kind: "DAY_CHECK",
    }),
  ).rejects.toThrow("future");
  const p = await previewReconciliation(f.admin, {
    from: f.day,
    through: f.day,
    kind: "DAY_CHECK",
  });
  expect(p.noPeriodLock).toBe(true);
  expect(p.bankEvidence).toBe("UNAVAILABLE");
});
it("captures exact account trial controls and refuses stale configuration previews", async () => {
  const f = await fixture(),
    c = await charges(owner, f.f);
  await post(f, c.p.operationId);
  await post(f, c.i.operationId);
  const input = { from: f.day, through: f.day, kind: "DAY_CHECK" },
    p = await previewReconciliation(f.admin, input);
  expect(p.trialDebitMinor).toBe(30000);
  expect(p.trialCreditMinor).toBe(30000);
  expect(p.trialBalance.find((a) => a.code === "4000")?.balanceMinor).toBe(-30000);
  const w = await accountingWorkspace(f.admin),
    a = w.accounts.find((a) => a.code === "4000")!;
  await saveAccountingAccount(f.admin, { ...a, ...review(), name: "Renamed revenue" });
  await expect(
    saveReconciliation(f.admin, { ...input, ...review(), previewFingerprint: p.fingerprint }),
  ).rejects.toThrow("changed");
});
it("exposes late source-component drift instead of treating balanced original journals as complete", async () => {
  const f = await fixture(),
    c = await charges(owner, f.f);
  await post(f, c.p.operationId);
  await owner.billingEntry.create({
    data: {
      practiceId: f.admin.practiceId,
      patientId: f.f.patientId,
      invoiceId: f.f.invoiceId,
      operationId: c.p.operationId,
      kind: "CHARGE",
      responsibility: "PATIENT",
      amountMinor: 100,
      description: "Synthetic late component",
      actorId: f.admin.userId,
      actorName: f.admin.name,
      createdAt: at(f.day),
    },
  });
  const p = await previewReconciliation(f.admin, {
    from: f.day,
    through: f.day,
    kind: "DAY_CHECK",
  });
  expect(p.exceptions.some((e) => e.code === "SOURCE_DRIFT")).toBe(true);
  expect(p.sourceChecks.find((s) => s.sourceId === c.p.operationId)?.state).toBe("DRIFT");
});
it("does not classify unknown receipt methods as verified manual receipt provenance", async () => {
  const f = await fixture();
  await payment(f, 1234, "UNKNOWN_METHOD");
  const p = await previewReconciliation(f.admin, {
    from: f.day,
    through: f.day,
    kind: "DAY_CHECK",
  });
  expect(p.period.manualMinor).toBe(0);
  expect(p.period.unclassifiedMinor).toBe(1234);
  expect(p.sourceChecks[0].amountMinor).toBeNull();
  expect(p.exceptions.some((e) => e.code === "SOURCE_UNAVAILABLE")).toBe(true);
});
it("keeps capture retries immutable and paginates complete exception evidence independently", async () => {
  const f = await fixture();
  for (let i = 0; i < 21; i++) await payment(f, 100 + i);
  const input = { from: f.day, through: f.day, kind: "DAY_CHECK" },
    p = await previewReconciliation(f.admin, input),
    d = { ...input, ...review(), previewFingerprint: p.fingerprint };
  const saved = await Promise.all([saveReconciliation(f.admin, d), saveReconciliation(f.admin, d)]);
  expect(saved[0]).toEqual(saved[1]);
  const a = await reconciliationWorkspace(f.admin, { run: saved[0].id }),
    b = await reconciliationWorkspace(f.admin, { run: saved[0].id, exceptionPage: "2" });
  expect(a.run?.exceptions).toHaveLength(20);
  expect(b.run?.exceptions.length).toBeGreaterThan(0);
  expect(a.run?.allExceptionTotal).toBe(p.exceptions.length);
  expect(parse(await reconciliationCsv(f.admin, saved[0].id), { columns: true })).toHaveLength(
    p.exceptions.length,
  );
});
it("enforces direct match-leg release rules and active receipt reservation uniqueness", async () => {
  const f = await fixture(),
    e = await payment(f),
    j = await post(f, e.operationId),
    l = await receiptLeg(f, j.id),
    s = await statement(f);
  await match(f, s.line.id, [l.id]);
  const current = await owner.accountingBankMatch.findFirstOrThrow({
    where: { lineId: s.line.id },
  });
  await expect(
    owner.accountingBankMatchLeg.deleteMany({ where: { matchId: current.id } }),
  ).rejects.toThrow("Unmatch the parent");
  await expect(
    owner.accountingBankMatch.update({
      where: { id: current.id },
      data: { active: false, version: 2 },
    }),
  ).rejects.toThrow("release their lines");
  await expect(owner.accountingBankMatch.delete({ where: { id: current.id } })).rejects.toThrow(
    "explicitly unmatched",
  );
});
async function receiveStock(f: F) {
  const { saveInventory } = await import("../src/lib/inventory/service"),
    { savePurchasing, purchasingWorkspace } =
      await import("../src/lib/inventory/purchasing-service"),
    today = (await import("../src/lib/format")).todayKey(f.admin.timezone),
    key = () => ({ operationKey: randomUUID(), reason: "Synthetic receipt control" });
  const loc = await owner.location.create({
      data: { practiceId: f.admin.practiceId, name: "Synthetic receiving", address: "Synthetic" },
    }),
    item = await saveInventory(f.admin, {
      kind: "ITEM",
      version: 0,
      item: {
        sku: "RECON-" + randomUUID(),
        name: "Synthetic frame",
        category: "FRAMES",
        stockUnit: "frame",
        manufacturer: "",
        model: "",
        variant: "",
        notes: "Private stock note",
        active: true,
      },
      ...key(),
    }),
    stock = await saveInventory(f.admin, {
      kind: "LOCATION",
      itemId: item.itemId,
      itemVersion: 1,
      locationId: loc.id,
      ...key(),
    });
  await saveInventory(f.admin, {
    kind: "OPENING",
    itemId: item.itemId,
    itemVersion: 1,
    stockId: stock.id,
    stockVersion: 1,
    quantity: "0",
    effectiveOn: "2020-01-01",
    reviewed: true,
    ...key(),
  });
  const supplier = await savePurchasing(f.admin, {
      kind: "SUPPLIER",
      version: 0,
      code: randomUUID(),
      name: "Synthetic supplier",
      contact: "",
      email: "",
      phone: "",
      address: "",
      notes: "Private supplier terms",
      active: true,
      ...key(),
    }),
    order = await savePurchasing(f.admin, {
      kind: "ORDER",
      version: 0,
      reference: randomUUID(),
      supplierId: supplier.id,
      locationId: loc.id,
      lines: [{ key: randomUUID(), stockId: stock.id, quantity: "10", unitCost: "12.34" }],
      ...key(),
    });
  let w = await purchasingWorkspace(f.admin, { order: order.id });
  await savePurchasing(f.admin, {
    kind: "ORDER_STATE",
    orderId: order.id,
    version: w.selected!.version,
    action: "ISSUE",
    sourceFingerprint: w.selected!.sourceFingerprint,
    reviewed: true,
    remainderAcknowledged: true,
    ...key(),
  });
  w = await purchasingWorkspace(f.admin, { order: order.id });
  await savePurchasing(f.admin, {
    kind: "RECEIVE",
    orderId: order.id,
    version: w.selected!.version,
    reference: randomUUID(),
    receivedOn: today,
    sourceFingerprint: w.selected!.sourceFingerprint,
    costChangesAcknowledged: false,
    lines: [{ orderLineId: w.selected!.lines[0].id, quantity: "3", unitCost: "12.34" }],
    reviewed: true,
    ...key(),
  });
  const receipt = await owner.inventoryReceipt.findFirstOrThrow({
    where: { practiceId: f.admin.practiceId, orderId: order.id },
  });
  return { receipt, today, orderId: order.id, supplierId: supplier.id };
}
it("reconciles actual received stock quantities and costs to posted purchase journals without inventing valuation", async () => {
  const f = await fixture(),
    s = await receiveStock(f),
    input = { sourceKind: "INVENTORY_RECEIPT", sourceId: s.receipt.id },
    preview = await previewAccounting(f.admin, input);
  await postAccounting(f.admin, { ...input, ...review(), previewFingerprint: preview.fingerprint });
  const p = await previewReconciliation(f.admin, {
    from: s.today,
    through: s.today,
    kind: "DAY_CHECK",
  });
  expect(p.period.purchaseMinor).toBe(3702);
  expect(p.sourceChecks.find((c) => c.sourceId === s.receipt.id)?.state).toBe("POSTED");
  expect(p.exceptions.some((e) => e.code === "RECEIPT_STOCK_LINK")).toBe(false);
  expect(JSON.stringify(p)).not.toMatch(/Private stock note|Private supplier terms/);
});
it("rejects receipt components without their physical movements and reports an empty receipt source", async () => {
  const f = await fixture(),
    s = await receiveStock(f),
    issued = await owner.inventoryOrderLine.findFirstOrThrow({
      where: { practiceId: f.admin.practiceId, orderId: s.orderId },
    }),
    r = await owner.inventoryReceipt.create({
      data: {
        practiceId: f.admin.practiceId,
        orderId: s.orderId,
        supplierId: s.supplierId,
        reference: randomUUID(),
        receivedOn: new Date(s.today),
        reason: "Synthetic missing physical linkage",
        actorId: f.admin.userId,
        actorName: f.admin.name,
        operationKey: randomUUID(),
      },
    });
  await expect(
    owner.inventoryReceiptLine.create({
      data: {
        practiceId: f.admin.practiceId,
        receiptId: r.id,
        orderLineId: issued.id,
        quantity: 1,
        unitCostMinor: 1234,
      },
    }),
  ).rejects.toThrow("stock movement");
  const p = await previewReconciliation(f.admin, {
    from: s.today,
    through: s.today,
    kind: "DAY_CHECK",
  });
  expect(p.sourceChecks.find((c) => c.sourceId === r.id)?.state).toBe("BLOCKED");
});
it("prevents balanced matches without review history and net-zero additions to an already-reviewed match", async () => {
  const f = await fixture(),
    e = await payment(f),
    j = await post(f, e.operationId),
    l = await receiptLeg(f, j.id),
    s = await statement(f);
  await expect(
    owner.$transaction(async (tx) => {
      const m = await tx.accountingBankMatch.create({
        data: { practiceId: f.admin.practiceId, lineId: s.line.id, actorName: f.admin.name },
      });
      await tx.accountingBankMatchLeg.create({
        data: { practiceId: f.admin.practiceId, matchId: m.id, journalLineId: l.id },
      });
    }),
  ).rejects.toThrow("attributed history");
  await match(f, s.line.id, [l.id]);
  const m = await owner.accountingBankMatch.findFirstOrThrow({ where: { lineId: s.line.id } }),
    extra = await payment(f, 500),
    positive = await post(f, extra.operationId),
    a = await receiptLeg(f, positive.id),
    reversal = await entry(owner, f.f, at(f.day, 13), "REVERSAL", 500, { reversesId: extra.id }),
    negative = await post(f, reversal.operationId),
    b = await owner.accountingJournalLine.findFirstOrThrow({
      where: { journalId: negative.id, creditMinor: { gt: 0n } },
    });
  await expect(
    owner.$transaction((tx) =>
      tx.accountingBankMatchLeg.createMany({
        data: [a, b].map((l) => ({
          practiceId: f.admin.practiceId,
          matchId: m.id,
          journalLineId: l.id,
        })),
      }),
    ),
  ).rejects.toThrow("every reviewed line");
  expect(await owner.accountingBankMatchLeg.count({ where: { matchId: m.id } })).toBe(1);
});
it("imports the advertised 500-row limit and keeps statement/exception pages and exports complete", async () => {
  const f = await fixture(),
    d = await bankBody(f, "5.00", {
      csv:
        "transaction_id,date,description,amount\n" +
        Array.from({ length: 500 }, (_, i) => `MAX-${i},${f.day},Synthetic deposit,0.01`).join(
          "\n",
        ),
    }),
    p = await previewStatement(f.admin, d);
  expect(p.rows).toHaveLength(500);
  const s = await importStatement(f.admin, {
      ...d,
      ...review(),
      previewFingerprint: p.fingerprint,
    }),
    r = await capture(f),
    w = await reconciliationWorkspace(f.admin, {
      statement: s.id,
      run: r.id,
      rowPage: "2",
      exceptionPage: "2",
    });
  expect(w.statement?.rows).toHaveLength(20);
  expect(w.run?.allExceptionTotal).toBe(500);
  expect(w.run?.exceptions).toHaveLength(20);
  expect(parse(await reconciliationCsv(f.admin, r.id), { columns: true })).toHaveLength(500);
  await expect(
    previewStatement(f.admin, {
      ...d,
      reference: "Too many",
      csv: d.csv + `\nOVER,${f.day},Extra,0.01`,
      closing: "5.01",
    }),
  ).rejects.toThrow("1–500");
});
