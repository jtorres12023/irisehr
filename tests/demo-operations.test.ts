import { it, expect, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { makeClient } from "../src/lib/client";
import { foundationBundle } from "../src/lib/demo/foundation-plan";
import { validateManifest } from "../src/lib/demo/manifest";
import { hash } from "../src/lib/demo/foundation";
import { validateClinicalPack } from "../src/lib/demo/clinical-pack";
import { validateCatalog, catalogPlan } from "../src/lib/demo/catalog";
import { operationsSchema, operationsPlan } from "../src/lib/demo/operations-pack";
import { applyFoundationTx } from "../scripts/demo/load-foundation";
import { applyCatalogTx, inspectCatalogTx } from "../scripts/demo/load-catalog";
import { applyClinicalTx, inspectClinicalTx } from "../scripts/demo/load-clinical";
import {
  applyOperationsTx,
  inspectOperationsTx,
  operationRows,
} from "../scripts/demo/load-operations";
const read = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
afterAll(() => owner.$disconnect());
it("requires fictional-only controls and all twelve linked clinical patients", () => {
  const p = read("demo/operations-stories.v1.json");
  expect(() =>
    operationsSchema.parse({ ...p, controls: { ...p.controls, externalDelivery: true } }),
  ).toThrow();
});
it("creates connected native operations, reconciles sources and preserves replay and manual edits", async () => {
  const manifest = validateManifest(read("demo/practice-pack.v1.1.json"));
  manifest.packId = "operations-unit-" + randomUUID();
  const b = foundationBundle(manifest, process.env);
  for (const r of b.records.filter((r) => r.table === "User"))
    r.data.email = b.plan.datasetId + "-" + r.data.email;
  b.contentFingerprint = hash(b.records);
  const c = validateCatalog(read("demo/optical-catalog.v1.json"));
  c.packId = "catalog-unit-" + randomUUID();
  const d = validateClinicalPack(read("demo/clinical-stories.v1.json"));
  d.packId = "clinical-unit-" + randomUUID();
  const pack = operationsSchema.parse(read("demo/operations-stories.v1.json"));
  pack.packId = "ops-unit-" + randomUUID();
  const p = operationsPlan(pack, b, d, c);
  const client = new Client({ connectionString: process.env.DIRECT_DATABASE_URL });
  await client.connect();
  try {
    await client.query("BEGIN");
    const x = b.plan;
    await client.query(
      'INSERT INTO "DemoDataset"(id,"packId","packVersion","snapshotId",mode,"anchorOn",timezone,"manifestFingerprint","environmentFingerprint",manifest) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)',
      [
        x.datasetId,
        x.packId,
        x.packVersion,
        x.snapshotId,
        x.mode,
        x.anchorOn,
        x.timezone,
        x.manifestFingerprint,
        x.environmentFingerprint,
        JSON.stringify(b.manifest),
      ],
    );
    await applyFoundationTx(client, b, "isolated-test-password");
    await client.query("COMMIT");
  } finally {
    await client.end();
  }
  await owner.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL TIME ZONE 'UTC'");
      await applyCatalogTx(tx, c, catalogPlan(c, b));
      await applyClinicalTx(tx, d, b);
      await tx.$executeRawUnsafe("SET CONSTRAINTS ALL IMMEDIATE");
    },
    { timeout: 240000, isolationLevel: "Serializable" },
  );
  const password = process.env.SEED_PASSWORD;
  process.env.SEED_PASSWORD = "short";
  try {
    await expect(
      owner.$transaction((tx) => applyOperationsTx(tx, pack, b, d, c), {
        timeout: 240000,
        isolationLevel: "Serializable",
      }),
    ).rejects.toThrow(/fictional portal activation/);
  } finally {
    process.env.SEED_PASSWORD = password;
  }
  expect(await owner.billingInvoice.count({ where: { practiceId: p.practiceId } })).toBe(0);
  expect(await owner.demoDataset.count({ where: { id: p.datasetId } })).toBe(0);
  const rollback = new Error("rollback operation fixture");
  try {
    await owner.$transaction(
      async (tx) => {
        const practiceIds = b.records
          .filter((r) => r.table === "Practice")
          .map((r) => String(r.data.id));
        const before = await operationRows(tx, practiceIds);
        expect((await inspectOperationsTx(tx, pack, b, d, c)).blockers).toEqual([]);
        expect((await operationRows(tx, practiceIds)).size).toBe(before.size);
        const result = await applyOperationsTx(tx, pack, b, d, c);
        await tx.$executeRawUnsafe("SET CONSTRAINTS ALL IMMEDIATE");
        await tx.$executeRawUnsafe("SET CONSTRAINTS ALL DEFERRED");
        expect(result.created).toBeGreaterThan(100);
        expect(result.advanced).toBeGreaterThan(10);
        expect(
          await tx.billingInvoice.count({ where: { practiceId: p.practiceId } }),
        ).toBeGreaterThan(11);
        expect(await tx.reportRun.count({ where: { practiceId: p.practiceId } })).toBe(4);
        expect((await inspectClinicalTx(tx, d, b)).blocked).toBe(false);
        expect((await applyClinicalTx(tx, d, b)).created).toBe(0);
        const timeExport = await tx.timePayrollExport.findFirstOrThrow({
          where: { practiceId: p.practiceId },
        });
        const rows = (
          timeExport.snapshot as { categoryRows: { category: string; durationMs: number }[] }
        ).categoryRows;
        expect(
          rows.filter((r) => r.category === "REGULAR").reduce((n, r) => n + r.durationMs, 0) /
            3600000,
        ).toBe(112);
        expect(
          rows.filter((r) => r.category === "OVERTIME").reduce((n, r) => n + r.durationMs, 0) /
            3600000,
        ).toBe(5);
        const entries = await tx.billingEntry.findMany({ where: { practiceId: p.practiceId } });
        const receiptRows = entries.filter(
          (e) =>
            e.kind === "PAYMENT" ||
            (e.reversesId && entries.find((x) => x.id === e.reversesId)?.kind === "PAYMENT"),
        );
        expect(-receiptRows.reduce((n, e) => n + e.amountMinor, 0)).toBe(59000);
        const journals = await tx.accountingJournal.findMany({
          where: { practiceId: p.practiceId },
        });
        expect(journals.length).toBeGreaterThan(20);
        expect(journals.every((j) => j.debitMinor === j.creditMinor)).toBe(true);
        const originalVisits = [...before.entries()].filter(([, r]) => r.table === "Encounter");
        const after = await operationRows(tx, practiceIds);
        expect(
          originalVisits.every(([id, r]) => after.get(id)?.fingerprint === r.fingerprint),
        ).toBe(true);

        expect((await inspectCatalogTx(tx, c, catalogPlan(c, b))).blocked).toBe(false);
        expect((await inspectOperationsTx(tx, pack, b, d, c)).blockers).toEqual([]);
        const replay = await applyOperationsTx(tx, pack, b, d, c);
        expect(replay.created).toBe(0);
        expect(replay.advanced).toBe(0);
        const changedPatient = await tx.patient.findFirstOrThrow({
          where: { practiceId: p.practiceId },
        });
        await tx.patient.update({
          where: { id: changedPatient.id },
          data: { phone: "208-555-0149" },
        });
        expect((await inspectOperationsTx(tx, pack, b, d, c)).blocked).toBe(true);
        throw rollback;
      },
      { timeout: 240000, isolationLevel: "Serializable" },
    );
  } catch (e) {
    if (e !== rollback) throw e;
  }
}, 240000);
