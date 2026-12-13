import { it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import type { Context } from "../src/lib/auth";
import {
  initializeAccounting,
  saveAccountingAccount,
  saveAccountingMapping,
  previewAccounting,
  postAccounting,
  accountingWorkspace,
} from "../src/lib/accounting/service";
import { demoAccounts, mappingRules } from "../src/lib/accounting/definitions";
import { cents } from "../src/lib/accounting/contract";
import {
  financialFixture,
  entry,
  charges,
  allocate,
  operation,
  remittancePosting,
  at,
  type FinancialFixture,
} from "./helpers/financial-fixture";
import { saveInventory } from "../src/lib/inventory/service";
import { savePurchasing, purchasingWorkspace } from "../src/lib/inventory/purchasing-service";
import { todayKey } from "../src/lib/format";
const owner = makeClient(process.env.DIRECT_DATABASE_URL),
  tag = randomUUID();
const roles = {
  admin: ["ADMIN"],
  otherAdmin: ["ADMIN"],
  front: ["FRONT_DESK"],
  doctor: ["OPTOMETRIST"],
  tech: ["TECHNICIAN"],
} as const;
beforeAll(async () => {
  for (const k of Object.keys(roles))
    await owner.user.create({
      data: {
        id: `acct-${k}-${tag}`,
        name: "Synthetic accountant",
        email: `acct-${k}-${tag}@example.test`,
        passwordHash: "unused",
      },
    });
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
const review = (extra = {}) => ({
  operationKey: randomUUID(),
  reason: "Synthetic reviewed accounting change",
  reviewed: true,
  ...extra,
});
async function fixture(setup = true) {
  const practice = await owner.practice.create({
    data: {
      id: "acct-" + randomUUID(),
      name: "Synthetic accounting",
      address: "Synthetic",
      timezone: "America/Boise",
    },
  });
  const contexts = {} as Record<keyof typeof roles, Context>;
  for (const [k, r] of Object.entries(roles)) {
    const userId = `acct-${k}-${tag}`;
    await owner.membership.create({ data: { practiceId: practice.id, userId, roles: [...r] } });
    contexts[k as keyof typeof roles] = {
      userId,
      name: "Synthetic accountant",
      email: userId + "@example.test",
      practiceId: practice.id,
      practiceName: practice.name,
      address: practice.address,
      timezone: practice.timezone,
      roles: [...r],
    };
  }
  if (setup) await initializeAccounting(contexts.admin, review());
  const f = await financialFixture(owner, contexts.admin);
  return { ...contexts, f };
}
type F = Awaited<ReturnType<typeof fixture>>;
const source = (id: string) => ({ sourceKind: "BILLING_OPERATION" as const, sourceId: id });
async function preview(f: F, id: string) {
  return previewAccounting(f.admin, source(id));
}
async function post(f: F, id: string, extra = {}) {
  const p = await preview(f, id);
  return postAccounting(f.admin, {
    ...source(id),
    previewFingerprint: p.fingerprint,
    ...review(),
    ...extra,
  });
}
async function charge(f: F, amount = 10000) {
  return entry(owner, f.f, at(f.f.day), "CHARGE", amount, {
    invoiceId: f.f.invoiceId,
    responsibility: "PATIENT",
  });
}
async function account(f: F, code: string, kind = "ASSET") {
  return saveAccountingAccount(f.admin, {
    ...review(),
    id: "",
    version: 0,
    code,
    name: "Synthetic alternate " + code,
    kind,
    active: true,
  });
}
async function mapping(f: F, sourceClass: string, debitCode?: string, creditCode?: string) {
  const w = await accountingWorkspace(f.admin),
    m = w.mappings.find((m) => m.id === sourceClass)!;
  return saveAccountingMapping(f.admin, {
    ...review(),
    sourceClass,
    version: m.current?.version || 0,
    debitAccountId: debitCode
      ? w.accounts.find((a) => a.code === debitCode)!.id
      : m.current!.debitAccountId,
    creditAccountId: creditCode
      ? w.accounts.find((a) => a.code === creditCode)!.id
      : m.current!.creditAccountId,
  });
}
it("defines reviewed USD demo accounts and explicit source directions without duplicate identities", () => {
  expect(new Set(demoAccounts.map((a) => a.code)).size).toBe(demoAccounts.length);
  expect(new Set(mappingRules.map((a) => a.id)).size).toBe(mappingRules.length);
  for (const r of mappingRules) {
    expect(demoAccounts.some((a) => a.code === r.debit && r.debitKinds.includes(a.kind))).toBe(
      true,
    );
    expect(demoAccounts.some((a) => a.code === r.credit && r.creditKinds.includes(a.kind))).toBe(
      true,
    );
  }
  expect(() => cents(0.1)).toThrow("exact-cent");
  expect(() => cents(Number.MAX_SAFE_INTEGER)).toThrow("exact-cent");
});
it("adopts configuration only after explicit review and preserves concurrent same-key retries", async () => {
  const f = await fixture(false),
    d = review();
  await expect(initializeAccounting(f.admin, { ...d, reviewed: false })).rejects.toThrow();
  const results = await Promise.all([
    initializeAccounting(f.admin, d),
    initializeAccounting(f.admin, d),
  ]);
  expect(results[0]).toEqual(results[1]);
  const w = await accountingWorkspace(f.admin);
  expect(w.accounts).toHaveLength(demoAccounts.length);
  expect(w.mappingTotal).toBe(mappingRules.length);
  expect(w.journalTotal).toBe(0);
  expect(w.operationTotal).toBe(1);
  await expect(initializeAccounting(f.admin, { ...d, reason: "Changed review" })).rejects.toThrow(
    "request key",
  );
  await expect(initializeAccounting(f.admin, review())).rejects.toThrow("already has");
});
it("previews and posts balanced exact-cent patient and insurance charge sources without clinical details", async () => {
  const f = await fixture(),
    e = await charges(owner, f.f),
    p = await preview(f, e.p.operationId);
  expect(p.issues).toEqual([]);
  expect(p.debitMinor).toBe(10000);
  expect(p.creditMinor).toBe(10000);
  expect(p.lines.map((l) => [l.account.code, l.debitMinor, l.creditMinor])).toEqual([
    ["1100", 10000, 0],
    ["4000", 0, 10000],
  ]);
  const r = await post(f, e.p.operationId),
    w = await accountingWorkspace(f.admin, { journal: r.id });
  expect(w.selected?.sources).toHaveLength(2);
  expect(w.selected?.sources.every((s) => s.snapshot.sourceSchemaVersion === 1)).toBe(true);
  expect(JSON.stringify(w.selected)).not.toMatch(
    /Private financial description|Private financial fixture/,
  );
  expect((await preview(f, e.i.operationId)).lines[0].account.code).toBe("1110");
});
it("keeps receipt clearing, unapplied credit and noncash allocation distinct within one actual billing transaction", async () => {
  const f = await fixture();
  await charges(owner, f.f);
  const billing = await import("../src/lib/billing/service"),
    before = await billing.billingAccount(f.admin, f.f.patientId);
  const payment = await billing.recordPayment(f.admin, {
    patientId: f.f.patientId,
    invoiceId: f.f.invoiceId,
    accountVersion: before.patient.billingVersion,
    operationKey: randomUUID(),
    amount: "120.00",
    method: "CASH",
    reference: "",
    note: "Synthetic actual payment",
    received: true,
  });
  const row = await owner.billingEntry.findUniqueOrThrow({ where: { id: payment.entryId! } });
  const p = await preview(f, row.operationId);
  expect(p.lines).toHaveLength(4);
  expect(p.debitMinor).toBe(22000);
  expect(
    p.lines
      .filter((l) => l.account.code === "2100")
      .reduce((n, l) => n + l.creditMinor - l.debitMinor, 0),
  ).toBe(2000);
  expect(p.evidence.find((s) => s.sourceKind === "BILLING_ALLOCATION")?.snapshot.provenance).toBe(
    "NONCASH_ALLOCATION",
  );
  await post(f, row.operationId);
  const after = await billing.billingAccount(f.admin, f.f.patientId);
  expect(after.totals.creditMinor).toBe(2000);
  expect(after.patient.billingVersion).toBe(before.patient.billingVersion + 1);
});
it("distinguishes manual receipt methods and portal sandbox clearing without claiming bank settlement", async () => {
  const f = await fixture();
  for (const method of [
    "CASH",
    "CHECK",
    "EXTERNAL_CARD",
    "BANK_TRANSFER",
    "OTHER",
    "PORTAL_SANDBOX",
  ]) {
    const e = await entry(owner, f.f, at(f.f.day), "PAYMENT", -1234, {
      method,
      ...(method === "PORTAL_SANDBOX" ? { receiptSnapshot: { environment: "SANDBOX" } } : {}),
    });
    const p = await preview(f, e.operationId);
    expect(p.issues).toEqual([]);
    expect(p.lines[0].account.code).toBe(method === "PORTAL_SANDBOX" ? "1020" : "1010");
    expect(p.settlement).toBe("UNAVAILABLE");
    expect(p.evidence.find((s) => s.sourceKind === "BILLING_ENTRY")?.snapshot.provenance).toBe(
      method === "PORTAL_SANDBOX" ? "PORTAL_SANDBOX" : "MANUAL_SYNTHETIC",
    );
  }
});
it("supports signed adjustments and standalone allocations without recording a second receipt", async () => {
  const f = await fixture(),
    adjustment = await entry(owner, f.f, at(f.f.day), "ADJUSTMENT", -1250, {
      invoiceId: f.f.invoiceId,
      responsibility: "PATIENT",
    });
  const p = await preview(f, adjustment.operationId);
  expect(p.lines.map((l) => [l.account.code, l.debitMinor, l.creditMinor])).toEqual([
    ["1100", 0, 1250],
    ["4090", 1250, 0],
  ]);
  await post(f, adjustment.operationId);
  const payment = await entry(owner, f.f, at(f.f.day), "PAYMENT", -2000, { method: "CHECK" });
  const allocation = await allocate(owner, f.f, payment.id, 1500, at(f.f.day, 13));
  const a = await preview(f, allocation.operationId);
  expect(a.lines.map((l) => l.account.code)).toEqual(["2100", "1100"]);
  expect(a.debitMinor).toBe(1500);
});
it("posts sandbox payer receipts and balanced responsibility transfer legs as one canonical transaction", async () => {
  const f = await fixture(),
    remit = await remittancePosting(owner, f.f, at(f.f.day));
  const op = await operation(owner, f.f, at(f.f.day), "REMITTANCE_POST");
  for (const [kind, responsibility, amount] of [
    ["INSURANCE_PAYMENT", "INSURANCE_PENDING", -8000],
    ["RESPONSIBILITY_TRANSFER", "PATIENT", 2000],
    ["RESPONSIBILITY_TRANSFER", "INSURANCE_PENDING", -2000],
  ] as const)
    await owner.billingEntry.create({
      data: {
        practiceId: f.admin.practiceId,
        patientId: f.f.patientId,
        invoiceId: f.f.invoiceId,
        operationId: op.id,
        kind,
        responsibility,
        amountMinor: amount,
        remittancePostingId: remit.id,
        description: "Private payer description",
        actorId: f.admin.userId,
        actorName: f.admin.name,
        createdAt: at(f.f.day),
      },
    });
  const p = await preview(f, op.id);
  expect(p.issues).toEqual([]);
  expect(p.lines).toHaveLength(6);
  expect(p.debitMinor).toBe(12000);
  expect(
    p.lines
      .filter((l) => l.account.code === "1190")
      .reduce((n, l) => n + l.debitMinor - l.creditMinor, 0),
  ).toBe(0);
  await post(f, op.id);
});
it("fails closed for unknown receipt or payer provenance and incomplete transfer legs", async () => {
  const f = await fixture();
  const bad = await entry(owner, f.f, at(f.f.day), "PAYMENT", -100, { method: "UNRECOGNIZED" });
  await expect(preview(f, bad.operationId)).rejects.toThrow("unsupported");
  await expect(
    entry(owner, f.f, at(f.f.day), "INSURANCE_PAYMENT", -100, {
      invoiceId: f.f.invoiceId,
      responsibility: "INSURANCE_PENDING",
    }),
  ).rejects.toThrow("billing_entry_shape");
  const portal = await entry(owner, f.f, at(f.f.day), "PAYMENT", -100, {
    method: "PORTAL_SANDBOX",
    receiptSnapshot: {},
  });
  await expect(preview(f, portal.operationId)).rejects.toThrow("Portal source");
  const remit = await remittancePosting(owner, f.f, at(f.f.day));
  const transfer = await entry(owner, f.f, at(f.f.day), "RESPONSIBILITY_TRANSFER", 100, {
    invoiceId: f.f.invoiceId,
    responsibility: "PATIENT",
    remittancePostingId: remit.id,
  });
  expect((await preview(f, transfer.operationId)).issues.join()).toContain("do not net to zero");
  expect((await accountingWorkspace(f.admin)).journalTotal).toBe(0);
});
it("requires the original journal before corrections, then reverses its exact accounts despite mapping changes and deactivation", async () => {
  const f = await fixture(),
    e = await entry(owner, f.f, at(f.f.day), "PAYMENT", -1000, { method: "CASH" });
  const reverse = await entry(owner, f.f, at(f.f.day, 13), "REVERSAL", 1000, { reversesId: e.id });
  expect((await preview(f, reverse.operationId)).issues.join()).toContain(
    "Post the original source",
  );
  const original = await post(f, e.operationId);
  await account(f, "1040");
  await mapping(f, "RECEIPT_CASH", "1040");
  const w = await accountingWorkspace(f.admin),
    old = w.accounts.find((a) => a.code === "1010")!;
  await saveAccountingAccount(f.admin, { ...review(), ...old, active: false });
  const p = await preview(f, reverse.operationId);
  expect(p.issues).toEqual([]);
  expect(p.lines.map((l) => l.account.code)).toEqual(["1010", "2100"]);
  expect(p.lines.every((l) => !!l.originalLineId && l.mappingVersion === 1)).toBe(true);
  const r = await post(f, reverse.operationId);
  const first = await accountingWorkspace(f.admin, { journal: original.id }),
    second = await accountingWorkspace(f.admin, { journal: r.id });
  for (const l of second.selected!.lines) {
    const o = first.selected!.lines.find((o) => o.id === l.originalLineId)!;
    expect([l.debitMinor, l.creditMinor]).toEqual([o.creditMinor, o.debitMinor]);
  }
});
it("preserves allocation correction links and original mapping revisions", async () => {
  const f = await fixture(),
    payment = await entry(owner, f.f, at(f.f.day, 8), "PAYMENT", -2000, { method: "CASH" });
  const a = await allocate(owner, f.f, payment.id, 1000, at(f.f.day, 9));
  await post(f, a.operationId);
  const reverse = await allocate(owner, f.f, payment.id, -1000, at(f.f.day, 10), a.id);
  const p = await preview(f, reverse.operationId);
  expect(p.issues).toEqual([]);
  expect(p.lines.map((l) => [l.account.code, l.debitMinor, l.creditMinor])).toEqual([
    ["2100", 0, 1000],
    ["1100", 1000, 0],
  ]);
  await post(f, reverse.operationId);
});
it("keeps posted account names/mapping revisions frozen and rejects stale previews after configuration changes", async () => {
  const f = await fixture(),
    e = await charge(f),
    p = await preview(f, e.operationId),
    w = await accountingWorkspace(f.admin),
    a = w.accounts.find((a) => a.code === "4000")!;
  await saveAccountingAccount(f.admin, { ...review(), ...a, name: "Renamed service revenue" });
  await expect(
    postAccounting(f.admin, {
      ...source(e.operationId),
      previewFingerprint: p.fingerprint,
      ...review(),
    }),
  ).rejects.toThrow("changed after preview");
  const r = await post(f, e.operationId),
    before = (await accountingWorkspace(f.admin, { journal: r.id })).selected;
  await account(f, "4010", "REVENUE");
  await mapping(f, "CHARGE_PATIENT", undefined, "4010");
  expect((await accountingWorkspace(f.admin, { journal: r.id })).selected).toEqual(before);
  const e2 = await charge(f, 2000);
  expect((await preview(f, e2.operationId)).lines[1].account.code).toBe("4010");
});
it("deduplicates concurrent posting and changed-key duplicates without rewriting source records", async () => {
  const f = await fixture(),
    e = await charge(f),
    p = await preview(f, e.operationId),
    d = { ...source(e.operationId), previewFingerprint: p.fingerprint, ...review() };
  const r = await Promise.all([postAccounting(f.admin, d), postAccounting(f.admin, d)]);
  expect(r[0].id).toBe(r[1].id);
  await expect(postAccounting(f.admin, { ...d, operationKey: randomUUID() })).rejects.toThrow(
    "changed after preview",
  );
  await expect(postAccounting(f.admin, { ...d, reason: "Different reason" })).rejects.toThrow(
    "request key",
  );
  expect((await accountingWorkspace(f.admin)).journalTotal).toBe(1);
  expect(await owner.billingEntry.findUnique({ where: { id: e.id } })).toEqual(e);
});
it("enforces account identity, active compatible mappings, stale versions and required review", async () => {
  const f = await fixture(),
    w = await accountingWorkspace(f.admin),
    a = w.accounts[0],
    m = w.mappings[0];
  await expect(
    saveAccountingAccount(f.admin, { ...review(), ...a, code: "CHANGED" }),
  ).rejects.toThrow("fixed");
  await expect(saveAccountingAccount(f.admin, { ...review(), ...a, version: 0 })).rejects.toThrow(
    "changed",
  );
  await expect(
    saveAccountingAccount(f.admin, {
      ...review(),
      id: "",
      version: 0,
      code: a.code,
      name: "Duplicate",
      kind: "ASSET",
      active: true,
    }),
  ).rejects.toThrow("already in use");
  await expect(
    saveAccountingMapping(f.admin, {
      ...review(),
      sourceClass: m.id,
      version: 1,
      debitAccountId: a.id,
      creditAccountId: a.id,
    }),
  ).rejects.toThrow("distinct active");
  await expect(
    saveAccountingMapping(f.admin, {
      ...review(),
      sourceClass: m.id,
      version: 0,
      debitAccountId: m.current!.debitAccountId,
      creditAccountId: m.current!.creditAccountId,
    }),
  ).rejects.toThrow("changed");
  const e = await charge(f);
  await expect(post(f, e.operationId, { reviewed: false })).rejects.toThrow();
});
it("blocks missing or inactive mappings without manufacturing zero-value postings", async () => {
  const f = await fixture(false),
    e = await charge(f);
  expect((await preview(f, e.operationId)).issues.join()).toContain(
    "Review active account mapping",
  );
  await initializeAccounting(f.admin, review());
  const w = await accountingWorkspace(f.admin),
    a = w.accounts.find((a) => a.code === "4000")!;
  await saveAccountingAccount(f.admin, { ...review(), ...a, active: false });
  expect((await preview(f, e.operationId)).issues.join()).toContain(
    "Review active account mapping",
  );
});
it("denies non-admin accounting even to clinical/billing users and revalidates membership/tenant/portal access", async () => {
  const f = await fixture(),
    e = await charge(f),
    r = await post(f, e.operationId),
    other = await fixture();
  for (const ctx of [f.front, f.doctor, f.tech]) {
    await expect(accountingWorkspace(ctx)).rejects.toThrow("role");
    await expect(previewAccounting(ctx, source(e.operationId))).rejects.toThrow("role");
    await expect(initializeAccounting(ctx, review())).rejects.toThrow("role");
  }
  await expect(previewAccounting(other.admin, source(e.operationId))).rejects.toThrow(
    "unavailable",
  );
  await expect(accountingWorkspace(other.admin, { journal: r.id })).rejects.toThrow("unavailable");
  expect((await accountingWorkspace(f.otherAdmin, { journal: r.id })).selected?.id).toBe(r.id);
  expect(await inPractice(f.admin.practiceId, (tx) => tx.accountingJournal.count())).toBe(0);
  expect(
    await inPractice(f.admin.practiceId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.accounting_user_id',${f.front.userId},true)`;
      return tx.accountingJournal.count();
    }),
  ).toBe(0);
  expect(
    await inPractice(f.admin.practiceId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.accounting_user_id',${f.admin.userId},true)`;
      await tx.$executeRaw`SELECT set_config('app.portal_patient_id','synthetic-portal',true)`;
      return tx.accountingJournal.count();
    }),
  ).toBe(0);
  await owner.membership.update({
    where: { userId_practiceId: { userId: f.admin.userId, practiceId: f.admin.practiceId } },
    data: { active: false },
  });
  await expect(accountingWorkspace(f.admin)).rejects.toThrow("access changed");
});
it("does not let accounting roles or mapping accounts cross practice boundaries", async () => {
  const f = await fixture(),
    other = await fixture(),
    w = await accountingWorkspace(f.admin),
    o = await accountingWorkspace(other.admin);
  await expect(
    saveAccountingMapping(f.admin, {
      ...review(),
      sourceClass: w.mappings[0].id,
      version: 1,
      debitAccountId: o.accounts[0].id,
      creditAccountId: w.mappings[0].current!.creditAccountId,
    }),
  ).rejects.toThrow("this practice");
  const forged = { ...f.admin, roles: ["FRONT_DESK"] as Context["roles"] };
  await expect(accountingWorkspace(forged)).rejects.toThrow("role");
});
it("paginates sources, journals, mapping revisions and attributed accounting history independently", async () => {
  const f = await fixture();
  for (let i = 0; i < 21; i++) await charge(f, 100 + i);
  const w = await accountingWorkspace(f.admin, { from: f.f.day, through: f.f.day }),
    next = await accountingWorkspace(f.admin, { from: f.f.day, through: f.f.day, sourcePage: "2" });
  expect(w.sourceTotal).toBe(21);
  expect(w.sources).toHaveLength(20);
  expect(next.sources).toHaveLength(1);
  for (let i = 0; i < 7; i++) await mapping(f, "CHARGE_PATIENT");
  for (const row of [...w.sources, ...next.sources]) await post(f, row.id);
  const journalFirst = await accountingWorkspace(f.admin),
    journalSecond = await accountingWorkspace(f.admin, { journalPage: "2" });
  expect(journalFirst.journalTotal).toBe(21);
  expect(journalFirst.journals).toHaveLength(20);
  expect(journalSecond.journals).toHaveLength(1);
  const history = await accountingWorkspace(f.admin, { mappingPage: "2" });
  expect(history.mappingTotal).toBe(mappingRules.length + 7);
  expect(history.mappingHistory).toHaveLength(mappingRules.length + 7 - 20);
  expect(history.sourcePage).toBe(1);
  const changes = await accountingWorkspace(f.admin, { operationPage: "2" });
  expect(changes.operationTotal).toBe(29);
  expect(changes.operations).toHaveLength(9);
});
it("rejects oversized component groups without partial posting or audit operations", async () => {
  const f = await fixture(),
    op = await operation(owner, f.f, at(f.f.day));
  await owner.billingEntry.createMany({
    data: Array.from({ length: 101 }, () => ({
      practiceId: f.admin.practiceId,
      patientId: f.f.patientId,
      invoiceId: f.f.invoiceId,
      operationId: op.id,
      kind: "CHARGE",
      responsibility: "PATIENT",
      amountMinor: 100,
      description: "Synthetic",
      actorId: f.admin.userId,
      actorName: f.admin.name,
    })),
  });
  await expect(preview(f, op.id)).rejects.toThrow("100 source components");
  expect((await accountingWorkspace(f.admin)).journalTotal).toBe(0);
});
async function purchase(f: F, unitCost = "12.34") {
  const pkey = () => ({ operationKey: randomUUID(), reason: "Synthetic purchasing fixture" });
  const location = await owner.location.create({
    data: { practiceId: f.admin.practiceId, name: "Synthetic", address: "Synthetic" },
  });
  const item = await saveInventory(f.admin, {
    kind: "ITEM",
    version: 0,
    item: {
      sku: randomUUID(),
      name: "Synthetic frame",
      category: "FRAMES",
      stockUnit: "frame",
      manufacturer: "",
      model: "",
      variant: "",
      notes: "Private inventory note",
      active: true,
    },
    ...pkey(),
  });
  const s = await saveInventory(f.admin, {
    kind: "LOCATION",
    itemId: item.itemId,
    itemVersion: 1,
    locationId: location.id,
    ...pkey(),
  });
  await saveInventory(f.admin, {
    kind: "OPENING",
    reviewed: true,
    itemId: item.itemId,
    itemVersion: 1,
    stockId: s.id,
    stockVersion: 1,
    quantity: "0",
    effectiveOn: "2020-01-01",
    ...pkey(),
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
    ...pkey(),
  });
  const order = await savePurchasing(f.admin, {
    kind: "ORDER",
    version: 0,
    reference: randomUUID(),
    supplierId: supplier.id,
    locationId: location.id,
    lines: [{ key: randomUUID(), stockId: s.id, quantity: "10", unitCost }],
    ...pkey(),
  });
  let w = await purchasingWorkspace(f.admin, { order: order.id });
  await savePurchasing(f.admin, {
    kind: "ORDER_STATE",
    reviewed: true,
    orderId: order.id,
    version: w.selected!.version,
    action: "ISSUE",
    sourceFingerprint: w.selected!.sourceFingerprint,
    remainderAcknowledged: true,
    ...pkey(),
  });
  w = await purchasingWorkspace(f.admin, { order: order.id });
  await savePurchasing(f.admin, {
    kind: "RECEIVE",
    reviewed: true,
    orderId: order.id,
    version: w.selected!.version,
    reference: randomUUID(),
    receivedOn: todayKey(f.admin.timezone),
    sourceFingerprint: w.selected!.sourceFingerprint,
    costChangesAcknowledged: false,
    lines: [{ orderLineId: w.selected!.lines[0].id, quantity: "3", unitCost }],
    ...pkey(),
  });
  return owner.inventoryReceipt.findFirstOrThrow({
    where: { practiceId: f.admin.practiceId, orderId: order.id },
  });
}
it("posts gross purchase receipt cost to pending-valuation and accrual clearing without inventing supplier payment", async () => {
  const f = await fixture(),
    r = await purchase(f),
    input = { sourceKind: "INVENTORY_RECEIPT" as const, sourceId: r.id },
    p = await previewAccounting(f.admin, input);
  expect(p.issues).toEqual([]);
  expect(p.debitMinor).toBe(3702);
  expect(p.lines.map((l) => l.account.code)).toEqual(["1200", "2200"]);
  const posted = await postAccounting(f.admin, {
    ...input,
    previewFingerprint: p.fingerprint,
    ...review(),
  });
  const w = await accountingWorkspace(f.admin, { journal: posted.id });
  expect(
    w.selected?.sources.find((s) => s.sourceKind === "INVENTORY_RECEIPT_LINE")?.snapshot.stockUnit,
  ).toBe("frame");
  expect(JSON.stringify(w.selected)).not.toMatch(/Private supplier terms|Private inventory note/);
});
it("keeps zero acquisition costs explicit instead of creating a zero journal", async () => {
  const f = await fixture(),
    r = await purchase(f, "0.00"),
    input = { sourceKind: "INVENTORY_RECEIPT" as const, sourceId: r.id },
    p = await previewAccounting(f.admin, input);
  expect(p.debitMinor).toBe(0);
  expect(p.issues.join()).toContain("Zero cost remains explicit");
  await expect(
    postAccounting(f.admin, { ...input, previewFingerprint: p.fingerprint, ...review() }),
  ).rejects.toThrow("Zero cost");
});
it("enforces immutable posted journals, lines, source evidence, mapping revisions and operation history", async () => {
  const f = await fixture(),
    e = await charge(f),
    r = await post(f, e.operationId);
  const line = await owner.accountingJournalLine.findFirstOrThrow({ where: { journalId: r.id } }),
    s = await owner.accountingJournalSource.findFirstOrThrow({ where: { journalId: r.id } }),
    m = await owner.accountingMapping.findFirstOrThrow({
      where: { practiceId: f.admin.practiceId },
    }),
    op = await owner.accountingOperation.findFirstOrThrow({
      where: { practiceId: f.admin.practiceId },
    });
  await expect(
    owner.accountingJournal.update({ where: { id: r.id }, data: { reason: "Rewrite" } }),
  ).rejects.toThrow();
  await expect(owner.accountingJournal.delete({ where: { id: r.id } })).rejects.toThrow();
  await expect(
    owner.accountingJournalLine.update({ where: { id: line.id }, data: { debitMinor: 1n } }),
  ).rejects.toThrow();
  await expect(
    owner.accountingJournalSource.update({ where: { id: s.id }, data: { snapshot: {} } }),
  ).rejects.toThrow();
  await expect(
    owner.accountingMapping.update({ where: { id: m.id }, data: { version: 9 } }),
  ).rejects.toThrow();
  await expect(owner.accountingOperation.delete({ where: { id: op.id } })).rejects.toThrow();
});
it("rejects direct incomplete or unbalanced journal inserts at deferred database boundaries", async () => {
  const f = await fixture(),
    e = await charge(f),
    r = await post(f, e.operationId),
    j = await owner.accountingJournal.findUniqueOrThrow({ where: { id: r.id } });
  const oldLines = await owner.accountingJournalLine.findMany({
    where: { journalId: r.id },
    orderBy: { ordinal: "asc" },
  });
  const newEntry = await charge(f);
  const raw = async (unbalanced: boolean) =>
    owner.$transaction(async (tx) => {
      const id = randomUUID();
      await tx.accountingJournal.create({ data: { ...j, id, sourceId: newEntry.operationId } });
      await tx.accountingJournalSource.createMany({
        data: [
          { sourceKind: "BILLING_OPERATION", sourceId: newEntry.operationId },
          { sourceKind: "BILLING_ENTRY", sourceId: newEntry.id },
        ].map((s) => ({
          ...s,
          id: randomUUID(),
          practiceId: f.admin.practiceId,
          journalId: id,
          fingerprint: "Synthetic",
          snapshot: {},
          href: "/billing",
          recordedAt: newEntry.createdAt,
        })),
      });
      for (const [i, l] of oldLines.entries()) {
        if (!unbalanced && i === 1) continue;
        await tx.accountingJournalLine.create({
          data: {
            ...l,
            id: randomUUID(),
            journalId: id,
            sourceId: newEntry.id,
            accountSnapshot: l.accountSnapshot as Prisma.InputJsonValue,
            ...(unbalanced && i === 1 ? { creditMinor: 9999n } : {}),
          },
        });
      }
    });
  await expect(raw(true)).rejects.toThrow("balanced exact-cent");
  await expect(raw(false)).rejects.toThrow("balanced exact-cent");
  expect((await accountingWorkspace(f.admin)).journalTotal).toBe(1);
});
it("rejects future source posting and preserves clinic-day timezone in previews and journals", async () => {
  const f = await fixture(),
    e = await entry(owner, f.f, new Date("2090-01-01T00:00Z"), "CHARGE", 100, {
      invoiceId: f.f.invoiceId,
      responsibility: "PATIENT",
    });
  expect((await preview(f, e.operationId)).issues.join()).toContain("Future source");
  const b = await entry(owner, f.f, new Date("2026-03-08T06:59:59Z"), "CHARGE", 100, {
    invoiceId: f.f.invoiceId,
    responsibility: "PATIENT",
  });
  const p = await preview(f, b.operationId);
  expect(p.sourceDate).toBe("2026-03-07");
  const r = await post(f, b.operationId);
  expect((await accountingWorkspace(f.admin, { journal: r.id })).selected?.timezone).toBe(
    "America/Boise",
  );
});
it("posts an actual invoice void and allocation corrections atomically without rewriting original charge journals", async () => {
  const f = await fixture(),
    originals = await charges(owner, f.f);
  const originalJournal = await post(f, originals.p.operationId);
  const payment = await entry(owner, f.f, at(f.f.day, 8), "PAYMENT", -2000, { method: "CASH" });
  const allocation = await allocate(owner, f.f, payment.id, 1500, at(f.f.day, 9));
  await post(f, allocation.operationId);
  const billing = await import("../src/lib/billing/service"),
    before = await billing.billingAccount(f.admin, f.f.patientId);
  const invoice = await owner.billingInvoice.findUniqueOrThrow({ where: { id: f.f.invoiceId } });
  const key = randomUUID();
  await billing.voidInvoice(f.admin, {
    operationKey: key,
    patientId: f.f.patientId,
    accountVersion: before.patient.billingVersion,
    invoiceId: invoice.id,
    version: invoice.version,
    reason: "Synthetic invoice source correction",
  });
  const op = await owner.billingOperation.findUniqueOrThrow({
    where: { practiceId_operationKey: { practiceId: f.admin.practiceId, operationKey: key } },
  });
  const p = await preview(f, op.id);
  expect(p.issues).toEqual([]);
  expect(p.lines).toHaveLength(6);
  expect(p.debitMinor).toBe(31500);
  expect(p.lines.filter((l) => l.originalLineId)).toHaveLength(2);
  await post(f, op.id);
  expect(
    (await accountingWorkspace(f.admin, { journal: originalJournal.id })).selected?.lines[1].account
      .code,
  ).toBe("4000");
});
it("blocks direct fake correction lines even when their amounts balance and mapped accounts match", async () => {
  const f = await fixture(),
    original = await charge(f),
    r = await post(f, original.operationId);
  const j = await owner.accountingJournal.findUniqueOrThrow({ where: { id: r.id } }),
    oldLines = await owner.accountingJournalLine.findMany({
      where: { journalId: r.id },
      orderBy: { ordinal: "asc" },
    });
  const unrelated = await charge(f);
  await expect(
    owner.$transaction(async (tx) => {
      const id = randomUUID();
      await tx.accountingJournal.create({ data: { ...j, id, sourceId: unrelated.operationId } });
      await tx.accountingJournalSource.createMany({
        data: [
          { sourceKind: "BILLING_OPERATION", sourceId: unrelated.operationId },
          { sourceKind: "BILLING_ENTRY", sourceId: unrelated.id },
        ].map((s) => ({
          ...s,
          id: randomUUID(),
          practiceId: f.admin.practiceId,
          journalId: id,
          fingerprint: "Synthetic",
          snapshot: {},
          href: "/billing",
          recordedAt: unrelated.createdAt,
        })),
      });
      for (const l of oldLines)
        await tx.accountingJournalLine.create({
          data: {
            ...l,
            id: randomUUID(),
            journalId: id,
            sourceId: unrelated.id,
            originalLineId: l.id,
            accountSnapshot: l.accountSnapshot as Prisma.InputJsonValue,
            debitMinor: l.creditMinor,
            creditMinor: l.debitMinor,
          },
        });
    }),
  ).rejects.toThrow("actual original source");
});
it("blocks a balanced direct posting that omits another component of the same source transaction", async () => {
  const f = await fixture(),
    e = await charge(f),
    r = await post(f, e.operationId),
    j = await owner.accountingJournal.findUniqueOrThrow({ where: { id: r.id } }),
    oldLines = await owner.accountingJournalLine.findMany({
      where: { journalId: r.id },
      orderBy: { ordinal: "asc" },
    });
  const pending = await charge(f);
  await owner.billingEntry.create({
    data: {
      practiceId: f.admin.practiceId,
      patientId: f.f.patientId,
      invoiceId: f.f.invoiceId,
      operationId: pending.operationId,
      kind: "CHARGE",
      responsibility: "PATIENT",
      amountMinor: 100,
      description: "Synthetic second component",
      actorId: f.admin.userId,
      actorName: f.admin.name,
    },
  });
  await expect(
    owner.$transaction(async (tx) => {
      const id = randomUUID();
      await tx.accountingJournal.create({ data: { ...j, id, sourceId: pending.operationId } });
      await tx.accountingJournalSource.createMany({
        data: [
          { sourceKind: "BILLING_OPERATION", sourceId: pending.operationId },
          { sourceKind: "BILLING_ENTRY", sourceId: pending.id },
        ].map((s) => ({
          ...s,
          id: randomUUID(),
          practiceId: f.admin.practiceId,
          journalId: id,
          fingerprint: "Synthetic",
          snapshot: {},
          href: "/billing",
          recordedAt: pending.createdAt,
        })),
      });
      for (const l of oldLines)
        await tx.accountingJournalLine.create({
          data: {
            ...l,
            id: randomUUID(),
            journalId: id,
            sourceId: pending.id,
            accountSnapshot: l.accountSnapshot as Prisma.InputJsonValue,
          },
        });
    }),
  ).rejects.toThrow("every component");
});
it("denies direct cross-tenant mapping references and account identity rewrites at database boundaries", async () => {
  const f = await fixture(),
    other = await fixture(),
    a = await owner.accountingAccount.findFirstOrThrow({
      where: { practiceId: f.admin.practiceId },
    }),
    foreign = await owner.accountingAccount.findFirstOrThrow({
      where: { practiceId: other.admin.practiceId },
    });
  await expect(
    owner.accountingAccount.update({ where: { id: a.id }, data: { code: "CHANGED", version: 2 } }),
  ).rejects.toThrow("immutable");
  await expect(owner.accountingAccount.delete({ where: { id: a.id } })).rejects.toThrow(
    "deactivated",
  );
  const m = await owner.accountingMapping.findFirstOrThrow({
    where: { practiceId: f.admin.practiceId },
  });
  await expect(
    owner.accountingMapping.create({
      data: {
        ...m,
        id: randomUUID(),
        version: 2,
        debitAccountId: foreign.id,
        accountSnapshot: m.accountSnapshot as Prisma.InputJsonValue,
      },
    }),
  ).rejects.toThrow();
});
