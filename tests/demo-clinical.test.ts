import { it, expect, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { makeClient } from "../src/lib/client";
import { foundationBundle } from "../src/lib/demo/foundation-plan";
import { validateManifest } from "../src/lib/demo/manifest";
import { hash } from "../src/lib/demo/foundation";
import {
  clinicalPlan,
  clinicalStories,
  validateClinicalPack,
  visitDates,
  storyFindings,
} from "../src/lib/demo/clinical-pack";
import { clinicalVisitAt, clinicalVisitLabel } from "../src/lib/demo/clinical-date";
import { ownershipExpectations } from "../src/lib/demo/ownership";
import { applyFoundationTx } from "../scripts/demo/load-foundation";
import { applyClinicalTx, inspectClinicalTx } from "../scripts/demo/load-clinical";
const pack = () =>
  validateClinicalPack(JSON.parse(readFileSync("demo/clinical-stories.v1.json", "utf8")));
const bundle = () => {
  const m = validateManifest(JSON.parse(readFileSync("demo/practice-pack.v1.1.json", "utf8")));
  m.packId = "clinical-unit-" + randomUUID();
  return foundationBundle(m, process.env);
};
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
afterAll(() => owner.$disconnect());
it("authors 80 coherent stories with historical visits and an unfinished new intake", () => {
  const p = pack(),
    b = bundle(),
    plan = clinicalPlan(p, b),
    stories = clinicalStories(p);
  expect(plan).toMatchObject({
    patients: 80,
    signedVisits: 169,
    draftVisits: 7,
    historySections: 480,
  });
  const nora = stories.find((s) => s.focus === "NEW")!;
  expect(visitDates(nora, p, b.plan.anchorOn)).toEqual([]);
  const draft = storyFindings(nora, b.plan.anchorOn, 0, true);
  expect(draft.assessment).toBeUndefined();
  expect(draft.od).toBeUndefined();
  for (const s of stories)
    for (const day of visitDates(s, p, b.plan.anchorOn)) expect(day < b.plan.anchorOn).toBe(true);
  const invalid = JSON.parse(JSON.stringify(p));
  invalid.stories[0].cylinderOD = -1;
  delete invalid.stories[0].axisOD;
  expect(() => validateClinicalPack(invalid)).toThrow(/axis/);
});
it("preserves the clinical day across timezones and validates chained ownership", () => {
  const e = { clinicalOn: "2024-01-12", createdAt: "2026-12-03T12:00:00Z" };
  expect(clinicalVisitAt(e)).toBe("2024-01-12T12:00:00.000Z");
  expect(clinicalVisitLabel(e, "America/Boise")).toContain("12");
  const c = [{ id: "a", seedFingerprint: "old" }],
    a = [{ claimId: "a", revision: 1, beforeFingerprint: "old", afterFingerprint: "new" }];
  expect(ownershipExpectations(c, a).get("a")).toBe("new");
  expect(() => ownershipExpectations(c, [{ ...a[0], beforeFingerprint: "wrong" }])).toThrow(
    /chain/,
  );
});
it("loads native longitudinal workflows atomically, preserves provenance and replays without writes", async () => {
  const b = bundle(),
    p = pack(),
    client = new Client({ connectionString: process.env.DIRECT_DATABASE_URL });
  for (const r of b.records.filter((r) => r.table === "User"))
    r.data.email = b.plan.datasetId + "-" + r.data.email;
  b.contentFingerprint = hash(b.records);
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL TIME ZONE 'UTC'");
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
  const rollback = new Error("rollback clinical test");
  try {
    await owner.$transaction(
      async (tx) => {
        const before = await tx.encounter.count();
        expect((await inspectClinicalTx(tx, p, b)).blocked).toBe(false);
        expect(await tx.encounter.count()).toBe(before);
        await tx.$executeRawUnsafe("SAVEPOINT failed_pack");
        const invalid = structuredClone(p);
        invalid.stories.find((s) => s.focus === "NEW")!.medical = "x".repeat(30000);
        await expect(applyClinicalTx(tx, invalid, b)).rejects.toThrow();
        await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT failed_pack");
        expect(await tx.encounter.count()).toBe(before);
        const result = await applyClinicalTx(tx, p, b);
        await tx.$executeRawUnsafe("SET CONSTRAINTS ALL IMMEDIATE");
        await tx.$executeRawUnsafe("SET CONSTRAINTS ALL DEFERRED");
        expect(result.advanced).toBe(87);
        expect(result.created).toBeGreaterThan(1000);
        const practiceId = clinicalPlan(p, b).practiceId;
        const visits = await tx.encounter.findMany({ where: { practiceId } });
        expect(visits.filter((e) => e.status === "SIGNED")).toHaveLength(169);
        expect(visits.filter((e) => e.status === "DRAFT")).toHaveLength(7);
        for (const e of visits.filter((e) => e.status === "SIGNED")) {
          expect(e.clinicalOn!.getTime()).toBeLessThan(e.createdAt.getTime());
          expect(e.signedAt!.getTime()).toBeGreaterThanOrEqual(e.createdAt.getTime());
          expect(e.demoImport).toMatchObject({ kind: "AUTOMATED_FICTIONAL", humanReviewed: false });
          expect(e.signedPdf!.byteLength).toBeGreaterThan(1000);
        }
        const historical = visits.find((e) => e.status === "SIGNED")!;
        const [publication] = await tx.$queryRawUnsafe<{ evidence: { visitOn: string } }[]>(
          "SELECT clinical_document_source($1,$2,$3,$4) AS evidence",
          practiceId,
          historical.patientId,
          "VISIT_SUMMARY",
          historical.id,
        );
        expect(publication.evidence.visitOn).toBe(
          historical.clinicalOn!.toISOString().slice(0, 10),
        );
        expect(await tx.addendum.count({ where: { practiceId } })).toBe(2);
        expect(await tx.prescription.count({ where: { practiceId } })).toBe(6);
        expect(await tx.contactLensFinalization.count({ where: { practiceId } })).toBe(2);
        expect(await tx.clinicalOrder.count({ where: { practiceId } })).toBe(3);
        expect(await tx.clinicalReferral.count({ where: { practiceId } })).toBe(1);
        expect(
          await tx.demoRecordAdvance.count({ where: { datasetId: clinicalPlan(p, b).datasetId } }),
        ).toBe(87);
        const replay = await applyClinicalTx(tx, p, b);
        expect(replay.created).toBe(0);
        expect(replay.advanced).toBe(0);
        const signed = visits.find((e) => e.status === "SIGNED")!;
        await tx.$executeRawUnsafe("SAVEPOINT immutable_test");
        await expect(
          tx.encounter.update({ where: { id: signed.id }, data: { clinicalOn: new Date() } }),
        ).rejects.toThrow();
        await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT immutable_test");
        await tx.$executeRawUnsafe("SAVEPOINT restricted_claims");
        await tx.$executeRawUnsafe("SET LOCAL ROLE iris_app");
        await expect(
          tx.$queryRawUnsafe('SELECT * FROM "DemoRecordAdvance" LIMIT 1'),
        ).rejects.toThrow();
        await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT restricted_claims");
        const patient = b.records.find(
          (r) => r.table === "Patient" && r.data.practiceId === practiceId,
        )!;
        await tx.patient.update({
          where: { id: String(patient.data.id) },
          data: { phone: "208-555-0199" },
        });
        expect((await inspectClinicalTx(tx, p, b)).blocked).toBe(true);
        throw rollback;
      },
      { timeout: 180000 },
    );
  } catch (e) {
    if (e !== rollback) throw e;
  }
}, 180000);
