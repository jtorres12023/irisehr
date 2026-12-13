import { verifyCheckpointFiles } from "./checkpoint-files";
import { Client } from "pg";
import { readFile, readdir, writeFile, stat } from "node:fs/promises";
import { resolve, relative } from "node:path";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { localPair, assertDemoEnvironment, marker, type Env } from "../../src/lib/demo/environment";
import { postgresEnv } from "./database";
export async function verifyBaseline(env: Env, kind: "source" | "demo" = "source") {
  if (kind === "demo") assertDemoEnvironment(env);
  else if (["demo", "e2e", "test"].includes(env.IRIS_RUN_CONTEXT || ""))
    throw new Error("Source restore verification cannot select a demo/test checkpoint.");
  const { owner } = localPair(env),
    root = resolve(kind === "demo" ? ".local/demo/checkpoints" : ".local/demo/baselines"),
    candidates = (await readdir(root, { withFileTypes: true }))
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
  const dirs: string[] = [];
  for (const name of candidates) {
    try {
      await Promise.all(
        ["baseline.json", "audit.json", "database.dump"].map((file) =>
          stat(resolve(root, name, file)),
        ),
      );
      dirs.push(name);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  if (!dirs.length) throw new Error("Capture a baseline first.");
  const folder = resolve(root, dirs.at(-1)!),
    baseline = JSON.parse(await readFile(resolve(folder, "baseline.json"), "utf8")),
    audit = JSON.parse(await readFile(resolve(folder, "audit.json"), "utf8")),
    archive = resolve(folder, "database.dump");
  const verifiedFiles = await verifyCheckpointFiles(folder, baseline.files);
  if (
    baseline.environment?.database !== owner.pathname.slice(1) ||
    audit.environment?.database !== baseline.environment.database
  )
    throw new Error("Checkpoint database identity does not match the selected source.");
  if (baseline.missingAttachments || baseline.mismatchedAttachments)
    throw new Error("Checkpoint attachments are incomplete or do not match declared hashes.");
  const database = "iris_verify_" + randomBytes(6).toString("hex"),
    adminUrl = new URL(owner);
  adminUrl.pathname = "/postgres";
  const admin = new Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  let created = false,
    verify: Client | undefined;
  let result: Record<string, unknown> | undefined;
  try {
    if (kind === "demo") {
      const {
        rows: [row],
      } = await admin.query(
        "SELECT shobj_description(oid,'pg_database') AS marker FROM pg_database WHERE datname=$1",
        [owner.pathname.slice(1)],
      );
      if (row?.marker !== marker("demo"))
        throw new Error("Demo checkpoint restore verification requires its managed source marker.");
    }
    await admin.query(`CREATE DATABASE "${database}"`);
    created = true;
    await admin.query(`REVOKE CONNECT ON DATABASE "${database}" FROM PUBLIC`);
    await admin.query(`COMMENT ON DATABASE "${database}" IS 'IRIS_BASELINE_VERIFICATION'`);
    const r = spawnSync(
      "pg_restore",
      ["--exit-on-error", "--single-transaction", "--no-password", "--dbname", database, archive],
      { env: postgresEnv(owner.toString()), encoding: "utf8", maxBuffer: 4 * 1024 * 1024 },
    );
    if (r.status !== 0)
      throw new Error("Baseline restore verification failed in its temporary database.");
    const verifyUrl = new URL(owner);
    verifyUrl.pathname = "/" + database;
    verify = new Client({ connectionString: verifyUrl.toString() });
    await verify.connect();
    await verify.query("SET TIME ZONE 'UTC'");
    for (const t of audit.tableCounts) {
      const name = '"' + t.table.replaceAll('"', '""') + '"';
      const {
        rows: [row],
      } = await verify.query(
        `SELECT COUNT(*)::integer AS count,encode(sha256(convert_to(COALESCE(string_agg(row_hash,'' ORDER BY row_hash),''),'UTF8')),'hex') AS fingerprint FROM(SELECT encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') AS row_hash FROM public.${name} t) data`,
      );
      if (row.count !== t.count || row.fingerprint !== t.fingerprint)
        throw new Error("Restored table fingerprint did not match its captured baseline.");
    }
    result = {
      schemaVersion: 1,
      status: "RESTORE_VERIFIED",
      verifiedAt: new Date().toISOString(),
      tablesMatched: audit.tableCounts.length,
      attachmentsMatched: verifiedFiles.attachmentsMatched,
      sourceDatabase: baseline.environment.database,
      incompleteFoldersPreserved: candidates.length - dirs.length,
      sourceContentFingerprint: audit.contentFingerprint,
      temporaryDatabaseRemoved: true,
    };
  } finally {
    await verify?.end();
    if (created) {
      const {
        rows: [row],
      } = await admin.query(
        "SELECT shobj_description(oid,'pg_database') AS marker FROM pg_database WHERE datname=$1",
        [database],
      );
      if (row?.marker !== "IRIS_BASELINE_VERIFICATION")
        throw new Error(
          "Temporary verification database marker changed; preserved for inspection.",
        );
      await admin.query(`DROP DATABASE "${database}"`);
    }
    await admin.end();
  }
  await writeFile(
    resolve(folder, "restore-verification.json"),
    JSON.stringify(result, null, 2) + "\n",
    { mode: 0o600 },
  );
  return { ...result, baseline: relative(process.cwd(), folder) };
}
