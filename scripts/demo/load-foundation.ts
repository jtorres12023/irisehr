import { ownershipExpectations } from "../../src/lib/demo/ownership";
import { Client } from "pg";
import { hashPassword } from "../../src/lib/password";
import { digest } from "../../src/lib/demo/manifest";
import {
  assertE2EEnvironment,
  marker,
  targetEnvironment,
  localPair,
  type Env,
} from "../../src/lib/demo/environment";
import type { FoundationBundle } from "../../src/lib/demo/foundation-plan";
import type { SeedRecord } from "../../src/lib/demo/foundation";
const quote = (s: string) => '"' + s.replaceAll('"', '""') + '"';
const jsonColumns = new Set(["windows", "draft", "snapshot", "detail"]);
export async function registerContract(client: Client, bundle: FoundationBundle) {
  await guard(client);
  const p = bundle.plan;
  const {
    rows: [old],
  } = await client.query('SELECT * FROM "DemoDataset" WHERE id=$1', [p.datasetId]);
  if (old) {
    if (
      old.manifestFingerprint !== p.manifestFingerprint ||
      old.environmentFingerprint !== p.environmentFingerprint
    )
      throw new Error("Prepared contract changed. Preserve it and create a new reviewed version.");
    return;
  }
  const {
    rows: [count],
  } = await client.query(
    'SELECT (SELECT COUNT(*) FROM "Practice")+(SELECT COUNT(*) FROM "User")+(SELECT COUNT(*) FROM "Patient") AS count',
  );
  if (Number(count.count) !== 0)
    throw new Error(
      "A different or unknown dataset is already populated. Existing records are preserved.",
    );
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
}
async function guard(client: Client) {
  const {
    rows: [row],
  } = await client.query(
    "SELECT current_database() AS name,shobj_description(oid,'pg_database') AS marker FROM pg_database WHERE datname=current_database()",
  );
  if (
    row.name === "iris_test" &&
    process.env.IRIS_RUN_CONTEXT === "test" &&
    process.env.NODE_ENV === "test"
  )
    return;
  if (row.name === "iris_e2e" && row.marker === marker("e2e")) {
    assertE2EEnvironment(process.env);
    return;
  }
  if (row.name !== "iris_demo" || row.marker !== marker("demo"))
    throw new Error("Foundation writes require the owned isolated demo database.");
}
export async function inspectFoundation(client: Client, bundle: FoundationBundle) {
  await guard(client);
  const {
    rows: [contract],
  } = await client.query('SELECT * FROM "DemoDataset" WHERE id=$1', [bundle.plan.datasetId]);
  const contractReady =
    !!contract &&
    contract.manifestFingerprint === bundle.plan.manifestFingerprint &&
    contract.environmentFingerprint === bundle.plan.environmentFingerprint;
  const { rows: claims } = await client.query('SELECT * FROM "DemoOwnedRecord"');
  const { rows: advances } = await client.query('SELECT * FROM "DemoRecordAdvance"');
  const expected = ownershipExpectations(claims, advances);
  const byRecord = new Map(claims.map((r) => [r.tableName + ":" + r.recordId, r]));
  const records: Array<{ table: string; key: string; id: unknown; status: string }> = [];
  for (const r of bundle.records) {
    const claim = byRecord.get(r.table + ":" + r.data.id);
    const {
      rows: [row],
    } = await client.query(
      `SELECT encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') AS fingerprint FROM public.${quote(r.table)} t WHERE id=$1`,
      [r.data.id],
    );
    const status = claim
      ? claim.datasetId !== bundle.plan.datasetId
        ? "OWNERSHIP_CONFLICT"
        : !row
          ? "MISSING_PRESERVE"
          : row.fingerprint !== expected.get(claim.id)
            ? "CHANGED_PRESERVE"
            : expected.get(claim.id) === claim.seedFingerprint
              ? "OWNED_UNCHANGED"
              : "OWNED_ADVANCED"
      : row
        ? "UNCLAIMED_CONFLICT"
        : "CREATE";
    records.push({ table: r.table, key: r.key, id: r.data.id, status });
  }
  const counts: Record<string, number> = {};
  for (const r of records) counts[r.status] = (counts[r.status] || 0) + 1;
  const parentIds = bundle.records.filter((r) => r.table === "Appointment").map((r) => r.data.id);
  const { rows: native } = await client.query(
    `SELECT ar.id,ar."appointmentId", ar.xmin::text AS revision_xid,a.xmin::text AS appointment_xid,c.xmin::text AS claim_xid,ar."before" IS NULL AND ar."after"=appointment_revision_snapshot(to_jsonb(a)) AS matches_parent,encode(sha256(convert_to(to_jsonb(ar)::text,'UTF8')),'hex') AS fingerprint FROM "AppointmentRevision" ar JOIN "Appointment" a ON a.id=ar."appointmentId" LEFT JOIN "DemoOwnedRecord" c ON c."tableName"='Appointment' AND c."recordId"=a.id AND c."datasetId"=$2 WHERE ar."appointmentId"=ANY($1::text[]) AND ar.version=1`,
    [parentIds, bundle.plan.datasetId],
  );
  const nativeRecords = native.map((r) => {
    const claim = byRecord.get("AppointmentRevision:" + r.id),
      parent = records.find((p) => p.table === "Appointment" && p.id === r.appointmentId);
    return {
      table: "AppointmentRevision",
      id: r.id,
      parentId: r.appointmentId,
      fingerprint: r.fingerprint,
      status: claim
        ? claim.datasetId !== bundle.plan.datasetId
          ? "OWNERSHIP_CONFLICT"
          : claim.seedFingerprint === r.fingerprint
            ? "OWNED_UNCHANGED"
            : "CHANGED_PRESERVE"
        : ["OWNED_UNCHANGED", "OWNED_ADVANCED"].includes(parent?.status || "") &&
            r.matches_parent &&
            r.revision_xid === r.appointment_xid &&
            r.revision_xid === r.claim_xid
          ? "PROVEN_NATIVE_CLAIM"
          : "UNCLAIMED_PRESERVE",
    };
  });
  for (const claim of claims.filter(
    (c) => c.datasetId === bundle.plan.datasetId && c.tableName === "AppointmentRevision",
  )) {
    if (!nativeRecords.some((r) => r.id === claim.recordId))
      nativeRecords.push({
        table: "AppointmentRevision",
        id: claim.recordId,
        parentId: null,
        fingerprint: claim.seedFingerprint,
        status: "MISSING_PRESERVE",
      });
  }
  for (const parent of records.filter(
    (r) => r.table === "Appointment" && ["OWNED_UNCHANGED", "OWNED_ADVANCED"].includes(r.status),
  )) {
    if (!nativeRecords.some((r) => r.parentId === parent.id))
      nativeRecords.push({
        table: "AppointmentRevision",
        id: null,
        parentId: parent.id,
        fingerprint: null,
        status: "MISSING_PRESERVE",
      });
  }
  const nativeCounts: Record<string, number> = {
    WILL_CREATE: records.filter((r) => r.table === "Appointment" && r.status === "CREATE").length,
  };
  for (const r of nativeRecords) nativeCounts[r.status] = (nativeCounts[r.status] || 0) + 1;
  const blocked =
    !contractReady ||
    records.some((r) => !["CREATE", "OWNED_UNCHANGED", "OWNED_ADVANCED"].includes(r.status)) ||
    nativeRecords.some((r) => !["OWNED_UNCHANGED", "PROVEN_NATIVE_CLAIM"].includes(r.status));
  return {
    phase: "16.1B",
    database: bundle.plan.target.database,
    datasetId: bundle.plan.datasetId,
    anchorOn: bundle.plan.anchorOn,
    mode: bundle.plan.mode,
    contentFingerprint: bundle.contentFingerprint,
    contractReady,
    blocked,
    counts,
    records,
    nativeRecords,
    nativeCounts,
    willDeleteRecords: false,
    willOverwriteRecords: false,
    externalDelivery: false,
  };
}
function replace(value: unknown, time: string, passwordHash: string, datasetId: string): unknown {
  if (value === "$LOAD_TIME") return time;
  if (value === "$PASSWORD_HASH") return passwordHash;
  if (value === "$DATASET_ID") return datasetId;
  if (Array.isArray(value)) return value.map((v) => replace(v, time, passwordHash, datasetId));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, replace(v, time, passwordHash, datasetId)]),
    );
  return value;
}
export async function applyFoundationTx(
  client: Client,
  bundle: FoundationBundle,
  password: string,
) {
  await guard(client);
  await client.query("SET LOCAL TIME ZONE 'UTC'");
  await client.query("SELECT pg_advisory_xact_lock(hashtext('iris-demo-foundation'))");
  const preview = await inspectFoundation(client, bundle);
  if (preview.blocked)
    throw new Error(
      "Load blocked by a missing/changed contract or conflicting/edited/missing owned records. All existing data is preserved.",
    );
  const pending = preview.records.filter((r) => r.status === "CREATE");
  if (!pending.length && !preview.nativeRecords.some((r) => r.status === "PROVEN_NATIVE_CLAIM"))
    return { ...preview, inserted: 0, unchanged: bundle.records.length, nativeClaimsCreated: 0 };
  if (pending.length && password.length < 12)
    throw new Error("A local SEED_PASSWORD of at least 12 characters is required.");
  const time = new Date().toISOString(),
    passwordHash = pending.length ? hashPassword(password) : "";
  await client.query(
    "SELECT set_config('app.appointment_actor','demo-pack-importer',true),set_config('app.appointment_name','Demo dataset importer',true),set_config('app.appointment_kind','DEMO_IMPORT',true),set_config('app.appointment_reason','Fictional initial appointment imported from the versioned demo pack',true)",
  );
  let inserted = 0;
  for (const r of bundle.records) {
    if (!pending.some((p) => p.table === r.table && p.id === r.data.id)) continue;
    const values = replace(r.data, time, passwordHash, bundle.plan.datasetId) as SeedRecord["data"];
    const fields = Object.keys(values);
    await client.query(
      `INSERT INTO public.${quote(r.table)}(${fields.map(quote).join(",")}) VALUES(${fields.map((_, i) => "$" + (i + 1)).join(",")})`,
      fields.map((f) => (jsonColumns.has(f) ? JSON.stringify(values[f]) : values[f])),
    );
    const {
      rows: [row],
    } = await client.query(
      `SELECT encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') AS fingerprint FROM public.${quote(r.table)} t WHERE id=$1`,
      [r.data.id],
    );
    await client.query(
      'INSERT INTO "DemoOwnedRecord"(id,"datasetId","tableName","recordId","recordKey","scenarioKey","seedFingerprint","sourceReferences") VALUES($1,$2,$3,$4,$5::jsonb,$6,$7,$8::jsonb)',
      [
        "claim-" + digest({ table: r.table, id: r.data.id }).slice(0, 32),
        bundle.plan.datasetId,
        r.table,
        r.data.id,
        JSON.stringify({ id: r.data.id }),
        r.scenario,
        row.fingerprint,
        JSON.stringify([
          {
            kind: "FICTIONAL_AUTHORED",
            phase: "16.1B",
            packVersion: bundle.plan.packVersion,
            recordKey: r.key,
            contentFingerprint: bundle.contentFingerprint,
          },
        ]),
      ],
    );
    inserted++;
  }
  const after = await inspectFoundation(client, bundle);
  if (after.blocked)
    throw new Error("Native appointment evidence did not match its exact newly inserted parent.");
  let nativeClaimsCreated = 0;
  for (const r of after.nativeRecords.filter((r) => r.status === "PROVEN_NATIVE_CLAIM")) {
    await client.query(
      'INSERT INTO "DemoOwnedRecord"(id,"datasetId","tableName","recordId","recordKey","scenarioKey","seedFingerprint","sourceReferences") VALUES($1,$2,$3,$4,$5::jsonb,$6,$7,$8::jsonb)',
      [
        "claim-" + digest({ table: r.table, id: r.id }).slice(0, 32),
        bundle.plan.datasetId,
        r.table,
        r.id,
        JSON.stringify({ id: r.id }),
        "calendar-foundation",
        r.fingerprint,
        JSON.stringify([
          {
            kind: "PROVEN_NATIVE_TRIGGER",
            parentId: r.parentId,
            proof:
              "Exact initial snapshot and same database transaction as unchanged owned parent and its original claim",
            phase: "16.1B",
          },
        ]),
      ],
    );
    nativeClaimsCreated++;
  }
  return { ...preview, inserted, unchanged: bundle.records.length - inserted, nativeClaimsCreated };
}
export async function runFoundation(base: Env, bundle: FoundationBundle, apply = false) {
  const { owner } = localPair(targetEnvironment(base, "demo")),
    client = new Client({ connectionString: owner.toString() });
  await client.connect();
  try {
    await client.query(
      apply
        ? "BEGIN ISOLATION LEVEL SERIALIZABLE"
        : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
    );
    await client.query("SET LOCAL TIME ZONE 'UTC'");
    const result = apply
      ? await applyFoundationTx(client, bundle, base.SEED_PASSWORD || "")
      : await inspectFoundation(client, bundle);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}
