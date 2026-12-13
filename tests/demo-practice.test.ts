import { it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { foundationBundle } from "../src/lib/demo/foundation-plan";
import { validateManifest } from "../src/lib/demo/manifest";
import { validateFoundation, hash } from "../src/lib/demo/foundation";
import { targetEnvironment } from "../src/lib/demo/environment";
import { applyFoundationTx, inspectFoundation } from "../scripts/demo/load-foundation";
const base = () =>
  validateManifest(JSON.parse(readFileSync("demo/practice-pack.v1.1.json", "utf8")));
const env = {
  APP_MODE: "synthetic",
  DATABASE_URL: "postgresql://iris_app:example@127.0.0.1:55432/iris",
  DIRECT_DATABASE_URL: "postgresql://iris_owner:example@127.0.0.1:55432/iris",
};
function bundle() {
  const m = base();
  m.packId = "unit-" + randomUUID();
  return foundationBundle(m, env);
}
it("authors a coherent roster, two clinics and a meaningful second tenant", () => {
  const b = foundationBundle(base(), env);
  expect(b.records.filter((r) => r.table === "User")).toHaveLength(10);
  expect(b.records.filter((r) => r.table === "Patient")).toHaveLength(84);
  expect(b.records.filter((r) => r.table === "Practice")).toHaveLength(2);
  expect(b.records.filter((r) => r.table === "Location")).toHaveLength(3);
  expect(b.records.filter((r) => r.table === "Appointment")).toHaveLength(190);
  expect(
    b.records.filter((r) =>
      ["TimeClockSession", "PayTimeEvent", "Encounter", "AppointmentNotice"].includes(r.table),
    ),
  ).toHaveLength(0);
  expect(() => validateFoundation(b.records)).not.toThrow();
});
it("matches every B reservation, produces stable IDs across pack versions, and rejects content drift", () => {
  const m = base(),
    a = foundationBundle(m, env),
    b = foundationBundle({ ...m, packVersion: "1.1.1" }, env);
  expect(a.records).toEqual(b.records);
  expect(a.plan.datasetId).not.toBe(b.plan.datasetId);
  expect(a.records.length).toBe(
    a.plan.records.filter(
      (r) => m.scenarios.find((s) => s.key === r.scenarioKey)?.phase === "16.1B",
    ).length,
  );
  expect(() => foundationBundle({ ...m, foundationFingerprint: "a".repeat(64) }, env)).toThrow(
    /differs/,
  );
});
it("builds a new explicitly anchored rolling snapshot without moving old rows", () => {
  const m = base(),
    a = foundationBundle(m, env),
    b = foundationBundle(m, env, "ROLLING", "2027-03-15");
  expect(a.plan.datasetId).not.toBe(b.plan.datasetId);
  expect(
    b.records
      .filter((r) => r.table === "Appointment")
      .every((r) => String(r.data.startsAt) >= "2027-03-15"),
  ).toBe(true);
  expect(() => validateFoundation(b.records)).not.toThrow();
  expect(a.plan.anchorOn).toBe("2026-12-02");
});
it("detects overlaps, absence conflicts and invalid relief", () => {
  const b = foundationBundle(base(), env);
  let rows = structuredClone(b.records),
    c = rows.find((r) => r.table === "CoverageAssignment")!;
  rows.push({ ...structuredClone(c), key: "duplicate-span" });
  expect(() => validateFoundation(rows)).toThrow(/overlap/);
  rows = structuredClone(b.records);
  rows.find((r) => r.table === "CoverageBreak")!.data.reliefId = "missing";
  expect(() => validateFoundation(rows)).toThrow(/relief/);
});
it("blocks automated contexts from targeting the populated demo database", () => {
  for (const context of ["test", "e2e"])
    expect(() => targetEnvironment({ ...env, IRIS_RUN_CONTEXT: context }, "demo")).toThrow();
});
async function transaction(fn: (client: Client, b: ReturnType<typeof bundle>) => Promise<void>) {
  const client = new Client({ connectionString: process.env.DIRECT_DATABASE_URL });
  await client.connect();
  await client.query("BEGIN");
  await client.query("SET LOCAL TIME ZONE 'UTC'");
  const b = bundle();
  for (const r of b.records.filter((r) => r.table === "User"))
    r.data.email = b.plan.datasetId + "-" + r.data.email;
  b.contentFingerprint = hash(b.records);
  try {
    await fn(client, b);
  } finally {
    await client.query("ROLLBACK");
    await client.end();
  }
}
async function contract(client: Client, b: ReturnType<typeof bundle>) {
  const p = b.plan;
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
      JSON.stringify(b.manifest),
    ],
  );
}
it("previews without writes and refuses an unprepared contract", () =>
  transaction(async (client, b) => {
    const preview = await inspectFoundation(client, b);
    expect(preview.blocked).toBe(true);
    expect(preview.counts.CREATE).toBe(b.records.length);
    await expect(applyFoundationTx(client, b, "valid-synthetic-password")).rejects.toThrow(
      /blocked/,
    );
    const {
      rows: [count],
    } = await client.query('SELECT COUNT(*)::int AS n FROM "Practice" WHERE id=$1', [
      b.records[0].data.id,
    ]);
    expect(count.n).toBe(0);
  }));
it("atomically loads exact ownership and replay creates no duplicates", () =>
  transaction(async (client, b) => {
    await contract(client, b);
    const first = await applyFoundationTx(client, b, "valid-synthetic-password");
    expect(first.inserted).toBe(b.records.length);
    expect(first.nativeClaimsCreated).toBe(
      b.records.filter((r) => r.table === "Appointment").length,
    );
    const {
      rows: [native],
    } = await client.query(
      'SELECT "actorId",kind FROM "AppointmentRevision" WHERE "appointmentId"=$1',
      [b.records.find((r) => r.table === "Appointment")!.data.id],
    );
    expect(native).toEqual({ actorId: "demo-pack-importer", kind: "DEMO_IMPORT" });
    const replay = await applyFoundationTx(client, b, "different-password-not-written");
    expect(replay.inserted).toBe(0);
    expect(replay.unchanged).toBe(b.records.length);
    expect((await inspectFoundation(client, b)).counts.OWNED_UNCHANGED).toBe(b.records.length);
    const {
      rows: [row],
    } = await client.query(
      'SELECT COUNT(*)::int AS n FROM "DemoOwnedRecord" WHERE "datasetId"=$1',
      [b.plan.datasetId],
    );
    expect(row.n).toBe(
      b.records.length + b.records.filter((r) => r.table === "Appointment").length,
    );
  }));
it("preserves edited owned rows and rejects writes after a mismatch", () =>
  transaction(async (client, b) => {
    await contract(client, b);
    await applyFoundationTx(client, b, "valid-synthetic-password");
    const user = b.records.find((r) => r.table === "User")!;
    await client.query('UPDATE "User" SET name=$1 WHERE id=$2', ["Edited by staff", user.data.id]);
    const preview = await inspectFoundation(client, b);
    expect(preview.blocked).toBe(true);
    expect(preview.counts.CHANGED_PRESERVE).toBe(1);
    await expect(applyFoundationTx(client, b, "valid-synthetic-password")).rejects.toThrow();
    const {
      rows: [row],
    } = await client.query('SELECT name FROM "User" WHERE id=$1', [user.data.id]);
    expect(row.name).toBe("Edited by staff");
  }));
it("refuses adoption of an existing unclaimed ID", () =>
  transaction(async (client, b) => {
    await contract(client, b);
    await client.query('INSERT INTO "Practice"(id,name,address) VALUES($1,$2,$3)', [
      b.records[0].data.id,
      "Existing practice",
      "Preserve",
    ]);
    expect((await inspectFoundation(client, b)).counts.UNCLAIMED_CONFLICT).toBe(1);
    await expect(applyFoundationTx(client, b, "valid-synthetic-password")).rejects.toThrow();
  }));
it("rolls back all domain rows and claims if a late insert fails", () =>
  transaction(async (client, b) => {
    await contract(client, b);
    b.records.at(-1)!.data.createdAt = "invalid-timestamp";
    await client.query("SAVEPOINT atomic_load");
    await expect(applyFoundationTx(client, b, "valid-synthetic-password")).rejects.toThrow();
    await client.query("ROLLBACK TO SAVEPOINT atomic_load");
    const {
      rows: [row],
    } = await client.query(
      'SELECT COUNT(*)::int AS n FROM "DemoOwnedRecord" WHERE "datasetId"=$1',
      [b.plan.datasetId],
    );
    expect(row.n).toBe(0);
    const {
      rows: [practice],
    } = await client.query('SELECT COUNT(*)::int AS n FROM "Practice" WHERE id=$1', [
      b.records[0].data.id,
    ]);
    expect(practice.n).toBe(0);
  }));

it("preserves missing owned records rather than silently recreating them", () =>
  transaction(async (client, b) => {
    await contract(client, b);
    await applyFoundationTx(client, b, "valid-synthetic-password");
    await client.query('DELETE FROM "ScheduleBlock" WHERE id=$1', [
      b.records.find((r) => r.table === "ScheduleBlock")!.data.id,
    ]);
    expect((await inspectFoundation(client, b)).counts.MISSING_PRESERVE).toBe(1);
    await expect(applyFoundationTx(client, b, "valid-synthetic-password")).rejects.toThrow();
  }));
