import { Client } from "pg";
import {
  localPair,
  targetEnvironment,
  marker,
  DEMO_ORIGIN,
  type Env,
} from "../../src/lib/demo/environment";
import { demoDateContext } from "../../src/lib/demo/presentation";
import { todayKey } from "../../src/lib/format";
import { checkDataset } from "./check";
export const demoMaintenanceEnvironment = (env: Env): Env => ({
  ...targetEnvironment(env, "demo"),
  APP_ORIGIN: DEMO_ORIGIN,
});
export async function demoStatus(base: Env) {
  const env = demoMaintenanceEnvironment(base),
    { owner } = localPair(env),
    client = new Client({ connectionString: owner.toString() });
  await client.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await client.query("SET LOCAL TIME ZONE 'UTC'");
    const {
      rows: [identity],
    } = await client.query(
      "SELECT shobj_description(oid,'pg_database') AS marker FROM pg_database WHERE datname=current_database()",
    );
    if (identity.marker !== marker("demo"))
      throw new Error("Demo maintenance requires the marked iris_demo database.");
    const { rows: datasets } = await client.query(
      'SELECT d.id,d."packId",d."packVersion",d."anchorOn"::text AS anchor,d.mode,d.timezone,d."createdAt" FROM "DemoDataset" d WHERE EXISTS(SELECT FROM "DemoOwnedRecord" r WHERE r."datasetId"=d.id) ORDER BY d."createdAt"',
    );
    const foundations = datasets.filter((d) => d.packId === "iris-realistic-practice");
    if (foundations.length !== 1)
      throw new Error("Exactly one loaded foundation is required for the walkthrough.");
    const foundation = foundations[0],
      dates = demoDateContext(foundation.anchor, todayKey(foundation.timezone));
    const {
      rows: [calendar],
    } = await client.query(
      'SELECT MIN("startsAt") AS "firstAppointment",MAX("startsAt") AS "lastAppointment",COUNT(*) FILTER(WHERE "startsAt">now() AND status NOT IN(\'CANCELLED\',\'NO_SHOW\'))::integer AS "futureAppointments" FROM "Appointment"',
    );
    await client.query("COMMIT");
    return {
      schemaVersion: 1,
      database: "iris_demo",
      readOnly: true,
      foundationId: foundation.id,
      dates,
      calendar,
      datasets,
      walkthrough: DEMO_ORIGIN + "/demo",
      maintenance: {
        replay:
          "Preview each existing loader, then apply the same immutable pack; changed/missing rows are preserved and block replay.",
        checkpoint: "npm run demo:checkpoint",
        verifyCheckpoint: "npm run demo:verify-checkpoint",
        dateRefresh:
          "Use the original sample dates, or add future work through normal scheduling. Existing clinical, posted, approved and audit timestamps are never shifted.",
        fullResetAvailable: false,
        automaticRedating: false,
        sourceEnvironmentChanged: false,
      },
    };
  } finally {
    await client.end();
  }
}
export async function verifyDemo(base: Env) {
  const status = await demoStatus(base),
    ownership = await checkDataset(base, status.foundationId),
    counts: Record<string, number> = {};
  for (const r of ownership.registeredRecords) counts[r.status] = (counts[r.status] || 0) + 1;
  const env = demoMaintenanceEnvironment(base),
    { owner } = localPair(env),
    client = new Client({ connectionString: owner.toString() });
  await client.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await client.query("SET LOCAL TIME ZONE 'UTC'");
    const {
      rows: [money],
    } = await client.query(
      'SELECT COUNT(*)::integer AS journals,COUNT(*) FILTER(WHERE "debitMinor"<>"creditMinor")::integer AS "unbalancedJournals" FROM "AccountingJournal"',
    );
    const {
      rows: [dates],
    } = await client.query(
      'SELECT COUNT(*) FILTER(WHERE e."clinicalOn"<p."dateOfBirth"::date)::integer AS "visitsBeforeBirth",COUNT(*) FILTER(WHERE e.status=\'SIGNED\' AND (e."signedPdf" IS NULL OR e."signedSnapshot" IS NULL))::integer AS "incompleteSignedRecords" FROM "Encounter" e JOIN "Patient" p ON p.id=e."patientId" AND p."practiceId"=e."practiceId"',
    );
    const { rows: negative } = await client.query(
      'SELECT "stockId",SUM(quantity) AS units FROM "InventoryMovement" GROUP BY "stockId" HAVING SUM(quantity)<0',
    );
    const { rows: exports } = await client.query('SELECT id,snapshot FROM "TimePayrollExport"');
    const badExports = exports.filter(
      (r) =>
        !r.snapshot.ready ||
        r.snapshot.blockers?.length ||
        !r.snapshot.categoryRows?.every(
          (a: { durationMs: number }) => Number.isSafeInteger(a.durationMs) && a.durationMs > 0,
        ),
    );
    await client.query("COMMIT");
    const ok =
      !counts.MISSING &&
      !counts.CHANGED_PRESERVE &&
      !money.unbalancedJournals &&
      !dates.visitsBeforeBirth &&
      !dates.incompleteSignedRecords &&
      !negative.length &&
      !badExports.length;
    return {
      ...status,
      status: ok ? "VERIFIED" : "PRESERVE_AND_REVIEW",
      ok,
      ownership: counts,
      unclaimedRows: ownership.unknownOrUnclaimedRows,
      controls: {
        ...money,
        ...dates,
        negativeStockPositions: negative.length,
        invalidTimeExports: badExports.length,
      },
      note: "Read-only captured checks; this is demo-data acceptance, not clinical, payroll, security or production certification. Unknown rows are preserved; valid later staff work can require review without being overwritten.",
    };
  } finally {
    await client.end();
  }
}
