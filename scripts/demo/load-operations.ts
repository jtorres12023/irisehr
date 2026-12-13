import { readFileSync } from "node:fs";
import { Prisma } from "@prisma/client";
import { makeClient } from "../../src/lib/client";
import type { Tx } from "../../src/lib/db";
import type { FoundationBundle } from "../../src/lib/demo/foundation-plan";
import type { ClinicalPack } from "../../src/lib/demo/clinical-pack";
import type { Catalog } from "../../src/lib/demo/catalog";
import { operationsPlan, type OperationsPack } from "../../src/lib/demo/operations-pack";
import {
  localPair,
  targetEnvironment,
  marker,
  assertE2EEnvironment,
  type Env,
} from "../../src/lib/demo/environment";
import { ownershipExpectations } from "../../src/lib/demo/ownership";
import { digest } from "../../src/lib/demo/manifest";
import { executeOperations } from "./operations-workflows";
const q = (s: string) => '"' + s.replaceAll('"', '""') + '"';
const json = (s: unknown) => JSON.parse(JSON.stringify(s));
type Row = {
  table: string;
  key: Record<string, string | number>;
  fingerprint: string;
  practiceId: string;
};
const identity = (table: string, key: Record<string, unknown>) =>
  table +
  ":" +
  JSON.stringify(Object.fromEntries(Object.entries(key).sort(([a], [b]) => a.localeCompare(b))));
export async function operationRows(tx: Tx, practiceIds?: string[]) {
  const tables = await tx.$queryRaw<
    { name: string; keys: string[] }[]
  >`SELECT t.tablename AS name,array_agg(a.attname::text ORDER BY a.attname) AS keys FROM pg_tables t JOIN pg_index i ON i.indrelid=('public.'||quote_ident(t.tablename))::regclass AND i.indisprimary JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey) WHERE t.schemaname='public' AND (EXISTS(SELECT FROM information_schema.columns c WHERE c.table_schema='public' AND c.table_name=t.tablename AND c.column_name='practiceId') OR t.tablename='Practice') GROUP BY t.tablename ORDER BY t.tablename`;
  const all = new Map<string, Row>();
  for (const t of tables) {
    if (t.name === "Session" || t.name === "PortalSession") continue;
    const key =
      "jsonb_build_object(" + t.keys.flatMap((k) => ["'" + k + "'", "t." + q(k)]).join(",") + ")";
    const rows = await tx.$queryRawUnsafe<Omit<Row, "table">[]>(
      `SELECT ${key} AS key,${q(t.name === "Practice" ? "id" : "practiceId")} AS "practiceId",encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') AS fingerprint FROM ${q(t.name)} t${practiceIds ? ` WHERE ${q(t.name === "Practice" ? "id" : "practiceId")}=ANY($1::text[])` : ""}`,
      ...(practiceIds ? [practiceIds] : []),
    );
    for (const r of rows) all.set(identity(t.name, r.key), { ...r, table: t.name });
  }
  return all;
}
async function guard(tx: Tx) {
  const [d] = await tx.$queryRaw<
    { name: string; marker: string }[]
  >`SELECT current_database() AS name,shobj_description(oid,'pg_database') AS marker FROM pg_database WHERE datname=current_database()`;
  if (
    d.name === "iris_test" &&
    process.env.IRIS_RUN_CONTEXT === "test" &&
    process.env.NODE_ENV === "test"
  )
    return;
  if (d.name === "iris_e2e" && d.marker === marker("e2e")) {
    assertE2EEnvironment(process.env);
    return;
  }
  if (d.name !== "iris_demo" || d.marker !== marker("demo"))
    throw Error("Operational loading requires the marked isolated demo database.");
}
export async function inspectOperationsTx(
  tx: Tx,
  pack: OperationsPack,
  b: FoundationBundle,
  clinical: ClinicalPack,
  catalog: Catalog,
) {
  await guard(tx);
  await tx.$executeRawUnsafe("SET LOCAL TIME ZONE 'UTC'");
  const p = operationsPlan(pack, b, clinical, catalog),
    blockers: string[] = [];
  if (
    pack.workflowFingerprint !==
    digest(readFileSync(new URL("./operations-workflows.ts", import.meta.url), "utf8"))
  )
    blockers.push(
      "Authored workflow content differs from its versioned manifest; create a reviewed revision.",
    );
  const datasets = await tx.demoDataset.findMany();
  for (const id of p.dependencies)
    if (!datasets.some((d) => d.id === id))
      blockers.push("Exact B/C/D dependencies must be loaded first.");
  const existing = datasets.find((d) => d.id === p.datasetId);
  if (existing && existing.manifestFingerprint !== p.manifestFingerprint)
    blockers.push("Operational contract drift; preserve the existing snapshot.");
  const claims = await tx.demoOwnedRecord.findMany(),
    advances = await tx.demoRecordAdvance.findMany(),
    expected = ownershipExpectations(claims, advances),
    rows = await operationRows(
      tx,
      b.records.filter((r) => r.table === "Practice").map((r) => String(r.data.id)),
    );
  const userClaims = claims.filter(
    (c) => c.tableName === "User" && p.dependencies.includes(c.datasetId),
  );
  const users = await tx.$queryRawUnsafe<{ id: string; fingerprint: string }[]>(
    `SELECT id,encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') AS fingerprint FROM "User" t WHERE id=ANY($1::text[])`,
    userClaims.map((c) => c.recordId),
  );
  for (const c of userClaims)
    if (users.find((u) => u.id === c.recordId)?.fingerprint !== expected.get(c.id))
      blockers.push("A source account changed; preserve it.");
  for (const claim of claims.filter((c) =>
    [...p.dependencies, p.datasetId].includes(c.datasetId),
  )) {
    const r = rows.get(identity(claim.tableName, claim.recordKey as Record<string, unknown>));
    if (r && r.practiceId !== p.practiceId) continue;
    // Global User rows are unchanged by operational services and checked by the foundation loader.
    if (claim.tableName === "User") continue;
    if (!r || r.fingerprint !== expected.get(claim.id))
      blockers.push(
        "An owned source record is missing or manually changed; preserve it: " +
          claim.tableName +
          ":" +
          claim.recordId +
          (!r ? " (missing)" : " (changed)"),
      );
  }
  if (
    !existing &&
    [...rows.values()].some(
      (r) =>
        r.practiceId === p.practiceId &&
        ["BillingInvoice", "OpticalOrder", "ReportRun", "TimeCorrection", "PortalAccess"].includes(
          r.table,
        ),
    )
  )
    blockers.push("Existing operational work cannot be adopted or replaced.");
  return {
    phase: "16.1E",
    database: "iris_demo",
    datasetId: p.datasetId,
    blocked: !!blockers.length,
    blockers: [...new Set(blockers)],
    alreadyLoaded: !!existing,
    willDelete: false,
    externalDelivery: false,
    realMoneyMovement: false,
  };
}
export async function applyOperationsTx(
  tx: Tx,
  pack: OperationsPack,
  b: FoundationBundle,
  clinical: ClinicalPack,
  catalog: Catalog,
) {
  await guard(tx);
  await tx.$executeRawUnsafe("SET LOCAL TIME ZONE 'UTC'");
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('iris-demo-foundation'))`;
  const preview = await inspectOperationsTx(tx, pack, b, clinical, catalog);
  if (preview.blocked) throw Error(preview.blockers.join(" "));
  if (preview.alreadyLoaded) return { ...preview, created: 0, advanced: 0 };
  const p = operationsPlan(pack, b, clinical, catalog),
    before = await operationRows(
      tx,
      b.records.filter((r) => r.table === "Practice").map((r) => String(r.data.id)),
    ),
    claims = await tx.demoOwnedRecord.findMany(),
    advances = await tx.demoRecordAdvance.findMany();
  await tx.demoDataset.create({
    data: {
      id: p.datasetId,
      packId: p.packId,
      packVersion: p.packVersion,
      snapshotId: b.plan.snapshotId,
      mode: b.plan.mode,
      anchorOn: new Date(p.anchorOn),
      timezone: "America/Boise",
      manifestFingerprint: p.manifestFingerprint,
      environmentFingerprint: b.plan.environmentFingerprint,
      manifest: json({
        pack,
        dependencies: p.dependencies,
        actualImportedAt: new Date().toISOString(),
      }),
    },
  });
  await tx.$executeRaw`SELECT set_config('app.tenant_id',${p.practiceId},true)`;
  const controls = await executeOperations(tx, b, p, catalog);
  await tx.$executeRawUnsafe("SET CONSTRAINTS ALL IMMEDIATE");
  await tx.$executeRawUnsafe("SET CONSTRAINTS ALL DEFERRED");
  const claimByKey = new Map(
    claims.map((c) => [identity(c.tableName, c.recordKey as Record<string, unknown>), c]),
  );
  const after = await operationRows(
    tx,
    b.records.filter((r) => r.table === "Practice").map((r) => String(r.data.id)),
  );
  let created = 0,
    advanced = 0;
  for (const [id, r] of before)
    if (!after.has(id)) throw Error("Operational import cannot remove pre-existing rows.");
  for (const [id, r] of after) {
    const previous = before.get(id);
    if (previous?.fingerprint === r.fingerprint) continue;
    if (r.practiceId !== p.practiceId)
      throw Error("Operational import cannot change another practice.");
    const claim = claimByKey.get(id);
    if (previous) {
      if (!claim) throw Error("Unowned pre-existing rows cannot be adopted or overwritten.");
      await tx.demoRecordAdvance.create({
        data: {
          claimId: claim.id,
          datasetId: p.datasetId,
          revision: 1 + advances.filter((a) => a.claimId === claim.id).length,
          beforeFingerprint: previous.fingerprint,
          afterFingerprint: r.fingerprint,
          reason:
            "Automated fictional operational workflows; original claim retained; no real transaction or delivery.",
        },
      });
      advanced++;
    } else {
      await tx.demoOwnedRecord.create({
        data: {
          datasetId: p.datasetId,
          tableName: r.table,
          recordId: String(r.key.id || r.key.eventId || digest(r.key)),
          recordKey: json(r.key),
          scenarioKey: "connected-operations",
          seedFingerprint: r.fingerprint,
          sourceReferences: json([
            {
              kind: "AUTOMATED_FICTIONAL",
              phase: "16.1E",
              packFingerprint: p.manifestFingerprint,
              externalDelivery: false,
            },
          ]),
        },
      });
      created++;
    }
  }
  return { ...preview, created, advanced, controls };
}
export async function runOperations(
  base: Env,
  pack: OperationsPack,
  b: FoundationBundle,
  clinical: ClinicalPack,
  catalog: Catalog,
  apply = false,
) {
  const { owner } = localPair(targetEnvironment(base, "demo")),
    client = makeClient(owner.toString());
  try {
    return await client.$transaction(
      (tx) =>
        apply
          ? applyOperationsTx(tx, pack, b, clinical, catalog)
          : inspectOperationsTx(tx, pack, b, clinical, catalog),
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        timeout: 240000,
        maxWait: 10000,
      },
    );
  } finally {
    await client.$disconnect();
  }
}
