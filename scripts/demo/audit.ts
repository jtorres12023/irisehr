import { Client } from "pg";
import { createHash } from "node:crypto";
import { readFile, mkdir, writeFile, copyFile, stat, chmod } from "node:fs/promises";
import { resolve, dirname, relative } from "node:path";
import { spawnSync } from "node:child_process";
import {
  localPair,
  databaseIdentity,
  assertDemoEnvironment,
  marker,
  type Env,
} from "../../src/lib/demo/environment";
import { postgresEnv } from "./database";
const humanColumns = new Set([
  "name",
  "displayName",
  "firstName",
  "lastName",
  "label",
  "title",
  "description",
  "notes",
  "reason",
  "medicalHistory",
  "ocularHistory",
  "allergies",
  "medications",
  "history",
  "findings",
  "payload",
  "subject",
  "body",
  "manufacturer",
  "model",
  "variant",
]);
const q = (v: string) => '"' + v.replaceAll('"', '""') + '"';
export async function inventoryDatabase(
  env: Env,
  withBaseline = false,
  kind: "source" | "demo" = "source",
) {
  if (kind === "demo") assertDemoEnvironment(env);
  else if (["demo", "e2e", "test"].includes(env.IRIS_RUN_CONTEXT || ""))
    throw new Error(
      "Source baselines cannot use managed demo/test contexts; use the separate demo checkpoint command.",
    );
  const { owner } = localPair(env),
    client = new Client({ connectionString: owner.toString() });
  await client.connect();
  const directory = resolve(
    ".local/demo",
    kind === "demo" ? "checkpoints" : withBaseline ? "baselines" : "audits",
    new Date().toISOString().replaceAll(/[:.]/g, "-") +
      "-" +
      Math.random().toString(16).slice(2, 8),
  );
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const archive = resolve(directory, "database.dump");
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await client.query("SET LOCAL TIME ZONE 'UTC'");
    if (kind === "demo") {
      const {
        rows: [row],
      } = await client.query(
        "SELECT shobj_description(oid,'pg_database') AS marker FROM pg_database WHERE datname=current_database()",
      );
      if (row?.marker !== marker("demo"))
        throw new Error("Demo checkpoint requires the marked iris_demo database.");
    }
    const {
      rows: [snapshot],
    } = await client.query("SELECT pg_export_snapshot() AS id");
    const { rows: tables } = await client.query(
      "SELECT tablename AS name FROM pg_tables WHERE schemaname='public' ORDER BY tablename",
    );
    const counts = [];
    for (const { name } of tables) {
      const {
        rows: [r],
      } = await client.query(
        `SELECT COUNT(*)::integer AS count,encode(sha256(convert_to(COALESCE(string_agg(row_hash,'' ORDER BY row_hash),''),'UTF8')),'hex') AS fingerprint FROM(SELECT encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') AS row_hash FROM public.${q(name)} t) data`,
      );
      const { rows: columns } = await client.query(
        "SELECT column_name AS name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1",
        [name],
      );
      const fields = columns.map((c) => c.name).filter((c) => humanColumns.has(c));
      let candidates = 0;
      if (fields.length) {
        const {
          rows: [c],
        } = await client.query(
          `SELECT COUNT(*)::integer AS count FROM public.${q(name)} t WHERE concat_ws(' ',${fields.map((c) => `t.${q(c)}::text`).join(",")}) ~* '(synthetic|placeholder|example item|test patient|test result)'`,
        );
        candidates = c.count;
      }
      counts.push({ table: name, ...r, placeholderCandidateRows: candidates });
    }
    const { rows: practices } = await client.query(
      'SELECT p.id,p.name,(SELECT COUNT(*)::integer FROM "Patient" x WHERE x."practiceId"=p.id) AS patients FROM "Practice" p ORDER BY p.id',
    );
    const { rows: columns } = await client.query(
      "SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='practiceId' ORDER BY table_name",
    );
    const population = [];
    for (const { table_name } of columns) {
      const { rows } = await client.query(
        `SELECT "practiceId",COUNT(*)::integer AS count FROM public.${q(table_name)} GROUP BY "practiceId" ORDER BY "practiceId"`,
      );
      population.push({ table: table_name, counts: rows });
    }
    const registryExists = tables.some((t) => t.name === "DemoOwnedRecord"),
      ownership = registryExists
        ? (
            await client.query(
              'SELECT "tableName","recordId","datasetId","scenarioKey","seedFingerprint" FROM "DemoOwnedRecord" ORDER BY "tableName","recordId"',
            )
          ).rows
        : [];
    const result = {
      schemaVersion: 1,
      capturedAt: new Date().toISOString(),
      environment: databaseIdentity(owner.toString()),
      readOnly: true,
      destructiveActions: [],
      tableCounts: counts,
      practices: practices.map((p) => ({
        ...p,
        classification: ["practice-meadow", "practice-river"].includes(p.id)
          ? "LEGACY_SEED_CANDIDATE"
          : /synthetic|test|fixture/i.test(p.name)
            ? "TEST_FIXTURE_CANDIDATE"
            : "UNKNOWN_PRESERVED",
        ownershipVerified: false,
      })),
      population,
      registeredOwnership: ownership,
      classificationWarning:
        "Names and legacy IDs are review hints, never authorization to delete or claim ownership.",
      contentFingerprint: createHash("sha256")
        .update(
          JSON.stringify(
            counts.map((c) => ({ table: c.table, count: c.count, fingerprint: c.fingerprint })),
          ),
        )
        .digest("hex"),
    };
    const files = [];
    if (withBaseline) {
      process.umask(0o077);
      const r = spawnSync(
        "pg_dump",
        ["--format=custom", "--no-password", `--snapshot=${snapshot.id}`, `--file=${archive}`],
        { env: postgresEnv(owner.toString()), encoding: "utf8" },
      );
      if (r.status !== 0)
        throw new Error("Local database archive failed; the source database was not modified.");
      await chmod(archive, 0o600);
      const list = spawnSync("pg_restore", ["--list", archive], { encoding: "utf8" });
      if (list.status !== 0) throw new Error("Archive catalog verification failed.");
      files.push({
        path: "database.dump",
        bytes: (await stat(archive)).size,
        sha256: createHash("sha256")
          .update(await readFile(archive))
          .digest("hex"),
      });
      const { rows: documents } = await client.query(
        'SELECT "storageKey",sha256,size FROM "Document" ORDER BY id',
      );
      const root = resolve(kind === "demo" ? ".local/demo/documents" : ".local/documents");
      for (const d of documents) {
        const file = resolve(root, d.storageKey);
        if (!file.startsWith(root + "/"))
          throw new Error("An attachment key leaves the document storage boundary.");
        const bytes = await readFile(file).catch(() => null);
        if (!bytes) {
          files.push({ path: relative(root, file), missing: true });
          continue;
        }
        const actualSha256 = createHash("sha256").update(bytes).digest("hex");
        const dest = resolve(directory, "documents", relative(root, file));
        await mkdir(dirname(dest), { recursive: true, mode: 0o700 });
        await copyFile(file, dest);
        await chmod(dest, 0o600);
        files.push({
          path: relative(directory, dest),
          bytes: bytes.length,
          sha256: actualSha256,
          declaredSha256: d.sha256,
          integrityMatches: actualSha256 === d.sha256,
        });
      }
    }
    await client.query("COMMIT");
    await writeFile(resolve(directory, "audit.json"), JSON.stringify(result, null, 2) + "\n", {
      mode: 0o600,
    });
    await writeFile(
      resolve(directory, "summary.md"),
      `# Local ${withBaseline ? "baseline" : "data audit"}\n\nCaptured: ${result.capturedAt}\n\nDatabase: ${result.environment.database}\n\n${counts.length} tables; ${practices.length} practices; ${counts.find((c) => c.table === "Patient")?.count ?? 0} patients.\n\n${practices.filter((p) => /synthetic|test|fixture/i.test(p.name)).length} practice names are fixture candidates only; unknown/manual records are preserved.\n\nNo deletion, patient-data rewrite or fixture ownership adoption was performed.\n\nReview audit.json for per-table fingerprints, placeholder candidates, tenant populations and registered ownership.\n`,
      { mode: 0o600 },
    );
    if (withBaseline)
      await writeFile(
        resolve(directory, "baseline.json"),
        JSON.stringify(
          {
            schemaVersion: 1,
            status: "ARCHIVE_VERIFIED",
            environment: result.environment,
            capturedAt: result.capturedAt,
            contentFingerprint: result.contentFingerprint,
            files,
            missingAttachments: files.filter((f) => "missing" in f).length,
            mismatchedAttachments: files.filter(
              (f) => "integrityMatches" in f && !f.integrityMatches,
            ).length,
            restorePolicy:
              "Restore into a separate, newly created local verification database. Never restore over the running presentation database.",
          },
          null,
          2,
        ) + "\n",
        { mode: 0o600 },
      );
    return {
      directory: relative(process.cwd(), directory),
      tables: counts.length,
      practices: practices.length,
      patients: counts.find((c) => c.table === "Patient")?.count ?? 0,
      contentFingerprint: result.contentFingerprint,
      ...(withBaseline ? { archive: relative(process.cwd(), archive) } : {}),
    };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await client.end();
  }
}
