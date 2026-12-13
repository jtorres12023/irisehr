import "../support/environment";
import { applyOperationsTx } from "../../../scripts/demo/load-operations";
import { operationsSchema } from "../../../src/lib/demo/operations-pack";
import type { Catalog } from "../../../src/lib/demo/catalog";
import type { ClinicalPack } from "../../../src/lib/demo/clinical-pack";
import { makeClient } from "../../../src/lib/client";
import { validateCatalog, catalogPlan } from "../../../src/lib/demo/catalog";
import { applyClinicalTx } from "../../../scripts/demo/load-clinical";
import { validateClinicalPack, clinicalPlan } from "../../../src/lib/demo/clinical-pack";
import { applyCatalogTx } from "../../../scripts/demo/load-catalog";

import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { foundationBundle } from "../../../src/lib/demo/foundation-plan";
import { validateManifest, digest } from "../../../src/lib/demo/manifest";
import { hash } from "../../../src/lib/demo/foundation";
import { applyFoundationTx } from "../../../scripts/demo/load-foundation";
const manifest = validateManifest(JSON.parse(readFileSync("demo/practice-pack.v1.1.json", "utf8")));
const suffix = randomUUID();
manifest.packId = "browser-foundation-" + suffix;
const bundle = foundationBundle(manifest, process.env);
bundle.plan.target.database = "iris_e2e";
bundle.plan.environmentFingerprint = digest(bundle.plan.target);
const accounts: Record<string, string> = {};
for (const r of bundle.records.filter((r) => r.table === "User")) {
  r.data.email = `${r.key}.${suffix}@iris.test`;
  accounts[r.key] = r.data.email as string;
}
bundle.contentFingerprint = hash(bundle.records);
const client = new Client({ connectionString: process.env.DIRECT_DATABASE_URL });
await client.connect();
try {
  await client.query("BEGIN");
  const p = bundle.plan;
  // A namespaced test copy in the managed E2E database; the public demo command refuses test contexts.
  await client.query(
    'INSERT INTO "DemoDataset"(id,"packId","packVersion","snapshotId",mode,"anchorOn",timezone,"manifestFingerprint","environmentFingerprint",manifest) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)',
    [
      p.datasetId,
      p.packId,
      p.packVersion,
      p.snapshotId,
      p.mode,
      p.anchorOn,
      p.timezone,
      p.manifestFingerprint,
      p.environmentFingerprint,
      JSON.stringify(bundle.manifest),
    ],
  );
  await applyFoundationTx(client, bundle, process.env.SEED_PASSWORD!);
  await client.query("COMMIT");
  let loadedCatalog: Catalog | undefined, loadedClinical: ClinicalPack | undefined;
  let catalogData: Record<string, unknown> | undefined;
  if (
    process.argv.includes("--catalog") ||
    process.argv.includes("--operations") ||
    process.argv.includes("--acceptance")
  ) {
    const catalog = validateCatalog(
      JSON.parse(readFileSync("demo/optical-catalog.v1.json", "utf8")),
    );
    catalog.packId = "browser-catalog-" + suffix;
    loadedCatalog = catalog;
    const p = catalogPlan(catalog, bundle),
      owner = makeClient(process.env.DIRECT_DATABASE_URL);
    try {
      await owner.$transaction((tx) => applyCatalogTx(tx, catalog, p), { timeout: 120000 });
      const first = await owner.inventoryItem.findFirstOrThrow({
        where: { practiceId: p.practiceId, sku: catalog.items[0].sku },
      });
      const trial = await owner.inventoryItem.findFirstOrThrow({
        where: {
          practiceId: p.practiceId,
          sku: catalog.items.find((i) => i.parameters.purpose === "TRIAL")!.sku,
        },
      });
      const pending = await owner.inventoryOrder.findFirstOrThrow({
        where: { practiceId: p.practiceId, reference: "MV-PO-PENDING" },
      });
      catalogData = {
        firstItem: first.id,
        trialItem: trial.id,
        pending: pending.id,
        items: catalog.items.length,
      };
    } finally {
      await owner.$disconnect();
    }
  }
  let clinicalData: Record<string, unknown> | undefined;
  if (
    process.argv.includes("--clinical") ||
    process.argv.includes("--operations") ||
    process.argv.includes("--acceptance")
  ) {
    const pack = validateClinicalPack(
      JSON.parse(readFileSync("demo/clinical-stories.v1.json", "utf8")),
    );
    pack.packId = "browser-clinical-" + suffix;
    loadedClinical = pack;
    const owner = makeClient(process.env.DIRECT_DATABASE_URL);
    try {
      await owner.$transaction((tx) => applyClinicalTx(tx, pack, bundle), { timeout: 180000 });
      const practiceId = clinicalPlan(pack, bundle).practiceId;
      const emmaId = String(
        bundle.records.find((r) => r.table === "Patient" && r.key === "emma-wilson")!.data.id,
      );
      const signed = await owner.encounter.findFirstOrThrow({
        where: { practiceId, patientId: emmaId, status: "SIGNED" },
        orderBy: { clinicalOn: "desc" },
      });
      const draft = await owner.encounter.findFirstOrThrow({
        where: { practiceId, patientId: emmaId, status: "DRAFT" },
      });
      clinicalData = {
        signed: signed.id,
        draft: draft.id,
        clinicalOn: signed.clinicalOn!.toISOString().slice(0, 10),
      };
    } finally {
      await owner.$disconnect();
    }
  }
  let operationsData: unknown;
  if (process.argv.includes("--operations") || process.argv.includes("--acceptance")) {
    const pack = operationsSchema.parse(
      JSON.parse(readFileSync("demo/operations-stories.v1.json", "utf8")),
    );
    pack.packId = "browser-operations-" + suffix;
    const owner = makeClient(process.env.DIRECT_DATABASE_URL);
    try {
      const result = await owner.$transaction(
        (tx) => applyOperationsTx(tx, pack, bundle, loadedClinical!, loadedCatalog!),
        { timeout: 240000, isolationLevel: "Serializable" },
      );
      operationsData = "controls" in result ? result.controls : undefined;
    } finally {
      await owner.$disconnect();
    }
  }
  let reviewData: unknown;
  if (process.argv.includes("--acceptance")) {
    const owner = makeClient(process.env.DIRECT_DATABASE_URL);
    const practiceId = String(
      bundle.records.find((r) => r.table === "Practice" && r.key === "meadow-vision")!.data.id,
    );
    try {
      const patients = await owner.patient.findMany({
        where: {
          practiceId,
          mrn: { in: Array.from({ length: 12 }, (_, i) => "MV-" + (1001 + i)) },
        },
        select: { id: true, mrn: true, firstName: true, lastName: true },
        orderBy: { mrn: "asc" },
      });
      const ids = patients.map((p) => p.id);
      reviewData = {
        patients,
        portal: await owner.portalAccess.findMany({
          where: { practiceId },
          select: { patientId: true, loginId: true },
        }),
        signedHashes: await owner.$queryRaw<
          { id: string; sha256: string }[]
        >`SELECT id,encode(sha256("signedPdf"),'hex') AS sha256 FROM "Encounter" WHERE "practiceId"=${practiceId} AND status='SIGNED'`,
        encounters: await owner.encounter.findMany({
          where: { practiceId, patientId: { in: ids } },
          select: { id: true, patientId: true, status: true, clinicalOn: true },
          orderBy: { clinicalOn: "desc" },
        }),
        prescriptions: await owner.prescription.findMany({
          where: { practiceId },
          select: { id: true, patientId: true, kind: true },
        }),
        invoices: await owner.billingInvoice.findMany({
          where: { practiceId },
          select: { id: true, patientId: true, status: true },
        }),
        statements: await owner.billingStatement.findMany({
          where: { practiceId },
          select: { id: true, patientId: true },
        }),
        claims: await owner.claim.findMany({
          where: { practiceId },
          select: { id: true, patientId: true },
        }),
        remittances: await owner.remittance.findMany({
          where: { practiceId },
          select: { id: true, patientId: true },
        }),
        orders: await owner.clinicalOrder.findMany({
          where: { practiceId },
          select: { id: true, patientId: true },
        }),
        referrals: await owner.clinicalReferral.findMany({
          where: { practiceId },
          select: { id: true, patientId: true },
        }),
        valuations: await owner.inventoryValuationCapture.findMany({
          where: { practiceId },
          select: { id: true },
        }),
        periods: await owner.accountingPeriod.findMany({
          where: { practiceId },
          select: { id: true },
        }),
        periodEvents: await owner.accountingPeriodEvent.findMany({
          where: { practiceId, kind: "SNAPSHOT" },
          select: { id: true, periodId: true },
        }),
      };
    } finally {
      await owner.$disconnect();
    }
  }
  const ref = (table: string, key: string) =>
    bundle.records.find((r) => r.table === table && r.key === key)!.data.id;
  console.log(
    JSON.stringify({
      accounts,
      catalog: catalogData,
      clinical: clinicalData,
      operations: operationsData,
      review: reviewData,
      nora: ref("Patient", "nora-bennett"),
      mia: ref("Patient", "mia-anderson"),
      anchor: p.anchorOn,
      practice: ref("Practice", "meadow-vision"),
      river: ref("Practice", "riverbend"),
      boise: ref("Location", "boise"),
      meridian: ref("Location", "meridian"),
      alex: ref("User", "alex-morgan"),
      emma: ref("Patient", "emma-wilson"),
    }),
  );
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  await client.end();
}
