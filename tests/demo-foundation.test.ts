import { it, expect, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { documentPath } from "../src/lib/documents";
import { makeClient } from "../src/lib/client";
import {
  localDatabase,
  localPair,
  targetEnvironment,
  assertE2EEnvironment,
  assertE2EConnection,
  type Env,
} from "../src/lib/demo/environment";
import { validateManifest, makePlan } from "../src/lib/demo/manifest";
const env: Env = {
  APP_MODE: "synthetic",
  APP_ORIGIN: "http://127.0.0.1:3000",
  DATABASE_URL: "postgresql://iris_app:example@127.0.0.1:55432/iris",
  DIRECT_DATABASE_URL: "postgresql://iris_owner:example@127.0.0.1:55432/iris",
};
const manifest = () => JSON.parse(readFileSync("demo/practice-pack.v1.json", "utf8"));
const managed = (): Env => ({
  ...targetEnvironment(env, "e2e"),
  IRIS_E2E_RUN_ID: "unit-run",
  IRIS_E2E_KEY: "unit-key",
});
it("rejects nonlocal databases and connection overrides", () => {
  for (const url of [
    "postgresql://user@remote.example/iris",
    "postgresql://user@localhost/iris?options=override",
    "postgresql://user@localhost/iris#override",
    "postgresql://user@localhost/iris-test",
  ])
    expect(() => localDatabase(url)).toThrow();
});
it("requires synthetic mode, separate roles and matching databases", () => {
  for (const value of [
    { ...env, APP_MODE: "production" },
    { ...env, DIRECT_DATABASE_URL: env.DATABASE_URL },
    { ...env, DATABASE_URL: env.DATABASE_URL!.replace("/iris", "/other") },
  ])
    expect(() => localPair(value)).toThrow();
});
it("derives isolated targets without modifying source configuration", () => {
  const before = { ...env };
  const next = managed();
  expect(next.DATABASE_URL).toContain("/iris_e2e");
  expect(next.APP_ORIGIN).toBe("http://127.0.0.1:3001");
  expect(next.IRIS_PRESENTATION_DATABASE).toBe("iris");
  expect(env).toEqual(before);
  expect(targetEnvironment(env, "demo").DATABASE_URL).toContain("/iris_demo");
});
it("requires the full managed test-run identity", () => {
  const next = managed();
  expect(() => assertE2EEnvironment(next)).not.toThrow();
  for (const key of [
    "IRIS_RUN_CONTEXT",
    "IRIS_E2E_RUN_ID",
    "IRIS_E2E_KEY",
    "IRIS_PRESENTATION_DATABASE",
    "APP_ORIGIN",
  ])
    expect(() => assertE2EEnvironment({ ...next, [key]: undefined })).toThrow();
});
it("rejects browser connections leaving the E2E database", () => {
  const next = managed();
  expect(() => assertE2EConnection(next.DIRECT_DATABASE_URL, next)).not.toThrow();
  expect(() => assertE2EConnection(env.DATABASE_URL, next)).toThrow();
  expect(() => assertE2EConnection(next.DATABASE_URL!.replace("55432", "55433"), next)).toThrow();
});
it("refuses to derive a presentation identity from test databases", () => {
  expect(() =>
    targetEnvironment(
      {
        ...env,
        DATABASE_URL: env.DATABASE_URL!.replace("/iris", "/iris_test"),
        DIRECT_DATABASE_URL: env.DIRECT_DATABASE_URL!.replace("/iris", "/iris_test"),
      },
      "e2e",
    ),
  ).toThrow();
});
it("produces deterministic, credential-free reservations with no writes", () => {
  const m = validateManifest(manifest()),
    a = makePlan(m, env);
  expect(makePlan(m, env)).toEqual(a);
  expect(a.willCreateDomainRecords).toBe(false);
  expect(a.willDeleteRecords).toBe(false);
  expect(a.willRewriteHistory).toBe(false);
  expect(JSON.stringify(a)).not.toContain("example@");
  expect(new Set(a.records.map((r) => r.id)).size).toBe(a.records.length);
});
it("separates frozen and explicitly dated rolling snapshots", () => {
  const m = validateManifest(manifest()),
    a = makePlan(m, env),
    b = makePlan(m, env, "ROLLING", "2026-12-03");
  expect(b.datasetId).not.toBe(a.datasetId);
  expect(b.anchorOn).toBe("2026-12-03");
  expect(() => makePlan(m, env, "FROZEN", "2026-02-30")).toThrow();
});
it("rejects duplicate reservations and scenario names", () => {
  let m = manifest();
  m.scenarios.push(m.scenarios[0]);
  expect(() => validateManifest(m)).toThrow();
  m = manifest();
  m.scenarios[1].recordKeys.push(m.scenarios[0].recordKeys[0]);
  expect(() => validateManifest(m)).toThrow();
});
it("rejects unknown, self and cyclic dependencies", () => {
  for (const deps of [["unknown-scenario"], ["practice-foundation"], ["staff-roster"]]) {
    const m = manifest();
    m.scenarios[0].dependsOn = deps;
    expect(() => validateManifest(m)).toThrow();
  }
});
it("reserves only existing Prisma tables", () => {
  const schema = readFileSync("prisma/schema.prisma", "utf8"),
    tables = new Set([...schema.matchAll(/^model (\w+) /gm)].map((m) => m[1]));
  for (const r of makePlan(validateManifest(manifest()), env).records)
    expect(tables.has(r.table)).toBe(true);
});
const owner = makeClient(process.env.DIRECT_DATABASE_URL!),
  runtime = makeClient(process.env.DATABASE_URL!);
afterAll(async () => {
  await owner.$disconnect();
  await runtime.$disconnect();
});
it("keeps the ownership registry inaccessible to the application role", async () => {
  for (const table of ["DemoDataset", "DemoOwnedRecord"])
    await expect(runtime.$queryRawUnsafe(`SELECT * FROM "${table}"`)).rejects.toThrow();
});
it("preserves immutable dataset contracts and rejects conflicting claims", async () => {
  const id = "contract-" + randomUUID();
  await owner.demoDataset.create({
    data: {
      id,
      packId: id,
      packVersion: "1.0.0",
      snapshotId: "frozen-2026-12-02",
      mode: "FROZEN",
      anchorOn: new Date("2026-12-02"),
      timezone: "America/Boise",
      manifestFingerprint: "a".repeat(64),
      environmentFingerprint: "b".repeat(64),
      manifest: { contract: true },
    },
  });
  await expect(
    owner.demoDataset.update({ where: { id }, data: { packVersion: "2.0.0" } }),
  ).rejects.toThrow();
  const claim = {
    datasetId: id,
    tableName: "Patient",
    recordId: id,
    recordKey: { id },
    scenarioKey: "patient-roster",
    seedFingerprint: "c".repeat(64),
    sourceReferences: [],
  };
  await owner.demoOwnedRecord.create({ data: claim });
  await expect(owner.demoOwnedRecord.create({ data: claim })).rejects.toThrow();
  await expect(owner.demoOwnedRecord.deleteMany({ where: { datasetId: id } })).rejects.toThrow();
  await expect(owner.demoDataset.delete({ where: { id } })).rejects.toThrow();
});

it("keeps service-test attachments outside presentation storage", () => {
  expect(documentPath("sample.pdf")).toContain("/.local/test/documents/sample.pdf");
});
