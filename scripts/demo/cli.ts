import "dotenv/config";
import { demoStatus, verifyDemo, demoMaintenanceEnvironment } from "./maintenance";
import { runOperations } from "./load-operations";
import { operationsSchema } from "../../src/lib/demo/operations-pack";
import { runClinical } from "./load-clinical";
import { validateClinicalPack } from "../../src/lib/demo/clinical-pack";

import { runCatalog } from "./load-catalog";
import { validateCatalog } from "../../src/lib/demo/catalog";
import { foundationBundle } from "../../src/lib/demo/foundation-plan";
import { registerContract, runFoundation } from "./load-foundation";
import { checkDataset } from "./check";
import { verifyBaseline } from "./verify-baseline";

import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Client } from "pg";
import { validateManifest, makePlan } from "../../src/lib/demo/manifest";
import {
  targetEnvironment,
  localPair,
  assertE2EEnvironment,
  type Env,
} from "../../src/lib/demo/environment";
import { prepareDatabase } from "./database";
import { inventoryDatabase } from "./audit";
const command = process.argv[2],
  flags = process.argv.slice(3),
  anchor = flags.find((a) => a.startsWith("--anchor="))?.slice(9),
  mode = flags.includes("--rolling") ? "ROLLING" : "FROZEN";
async function main() {
  process.umask(0o077);
  if (
    flags.some(
      (f) => f !== "--rolling" && f !== "--apply" && !/^--anchor=\d{4}-\d{2}-\d{2}$/.test(f),
    ) ||
    flags.filter((f) => f.startsWith("--anchor=")).length > 1
  )
    throw new Error("Unknown or duplicate demo-tool option.");
  if (
    flags.includes("--apply") &&
    !["load", "catalog", "clinical", "operations"].includes(command || "")
  )
    throw new Error(
      "--apply is supported by demo:load, demo:catalog, demo:clinical and demo:operations.",
    );
  if (mode === "ROLLING" && !anchor)
    throw new Error("Rolling snapshots require an explicit --anchor=YYYY-MM-DD.");
  if (["status", "verify", "checkpoint", "verify-checkpoint"].includes(command || "")) {
    if (flags.length)
      throw new Error("Demo maintenance commands do not accept load, redating or reset options.");
    const result =
      command === "status"
        ? await demoStatus(process.env)
        : command === "verify"
          ? await verifyDemo(process.env)
          : command === "checkpoint"
            ? await inventoryDatabase(demoMaintenanceEnvironment(process.env), true, "demo")
            : await verifyBaseline(demoMaintenanceEnvironment(process.env), "demo");
    if (command === "verify") {
      await mkdir(".local/demo/acceptance", { recursive: true, mode: 0o700 });
      const file = resolve(
        ".local/demo/acceptance",
        new Date().toISOString().replaceAll(/[:.]/g, "-") + ".json",
      );
      await writeFile(file, JSON.stringify(result, null, 2) + "\n", { mode: 0o600 });
      console.log(JSON.stringify({ ...result, receipt: file }, null, 2));
      if ("ok" in result && !result.ok) process.exitCode = 1;
    } else console.log(JSON.stringify(result, null, 2));
    return;
  }
  const manifest = validateManifest(
    JSON.parse(await readFile("demo/practice-pack.v1.1.json", "utf8")),
  );
  const bundle = foundationBundle(manifest, process.env, mode, anchor);
  const plan = bundle.plan;
  if (command === "operations") {
    const pack = operationsSchema.parse(
      JSON.parse(await readFile("demo/operations-stories.v1.json", "utf8")),
    );
    const clinical = validateClinicalPack(
      JSON.parse(await readFile("demo/clinical-stories.v1.json", "utf8")),
    );
    const catalog = validateCatalog(
      JSON.parse(await readFile("demo/optical-catalog.v1.json", "utf8")),
    );
    const result = await runOperations(
      process.env,
      pack,
      bundle,
      clinical,
      catalog,
      flags.includes("--apply"),
    );
    await mkdir(".local/demo/plans", { recursive: true, mode: 0o700 });
    const file = resolve(
      ".local/demo/plans",
      result.datasetId +
        "-" +
        (flags.includes("--apply") ? "load" : "preview") +
        "-" +
        new Date().toISOString().replaceAll(/[:.]/g, "-") +
        ".json",
    );
    await writeFile(file, JSON.stringify(result, null, 2) + "\n", { mode: 0o600 });
    console.log(
      JSON.stringify({ ...result, receipt: file, applied: flags.includes("--apply") }, null, 2),
    );
    return;
  }
  if (command === "clinical") {
    const pack = validateClinicalPack(
      JSON.parse(await readFile("demo/clinical-stories.v1.json", "utf8")),
    );
    const result = await runClinical(process.env, pack, bundle, flags.includes("--apply"));
    await mkdir(".local/demo/plans", { recursive: true, mode: 0o700 });
    const file = resolve(
      ".local/demo/plans",
      result.datasetId +
        "-" +
        (flags.includes("--apply") ? "load" : "preview") +
        "-" +
        new Date().toISOString().replaceAll(/[:.]/g, "-") +
        ".json",
    );
    await writeFile(file, JSON.stringify(result, null, 2) + "\n", { mode: 0o600 });
    const { records, ...summary } = result;
    console.log(
      JSON.stringify({ ...summary, receipt: file, applied: flags.includes("--apply") }, null, 2),
    );
    if (result.blocked) process.exitCode = 1;
    return;
  }
  if (command === "catalog") {
    const catalog = validateCatalog(
      JSON.parse(await readFile("demo/optical-catalog.v1.json", "utf8")),
    );
    const result = await runCatalog(process.env, catalog, bundle, flags.includes("--apply"));
    await mkdir(".local/demo/plans", { recursive: true, mode: 0o700 });
    const file = resolve(
      ".local/demo/plans",
      result.datasetId +
        "-" +
        (flags.includes("--apply") ? "load" : "preview") +
        "-" +
        new Date().toISOString().replaceAll(/[:.]/g, "-") +
        ".json",
    );
    await writeFile(file, JSON.stringify(result, null, 2) + "\n", { mode: 0o600 });
    const { records, ...summary } = result;
    console.log(
      JSON.stringify({ ...summary, receipt: file, applied: flags.includes("--apply") }, null, 2),
    );
    if (result.blocked) process.exitCode = 1;
    return;
  }
  if (command === "verify-baseline") {
    console.log(JSON.stringify(await verifyBaseline(process.env), null, 2));
    return;
  }
  if (command === "check") {
    console.log(JSON.stringify(await checkDataset(process.env, plan.datasetId), null, 2));
    return;
  }
  if (command === "audit" || command === "baseline") {
    console.log(
      JSON.stringify(await inventoryDatabase(process.env, command === "baseline"), null, 2),
    );
    return;
  }
  if (command === "plan") {
    console.log(JSON.stringify(plan, null, 2));
    return;
  }
  if (command === "prepare") {
    const prepared = await prepareDatabase(process.env, "demo"),
      { owner } = localPair(prepared.env);
    const client = new Client({ connectionString: owner.toString() });
    await client.connect();
    try {
      await client.query("BEGIN");
      await registerContract(client, bundle);
      await client.query("COMMIT");
      await mkdir(".local/demo/plans", { recursive: true, mode: 0o700 });
      await writeFile(
        resolve(".local/demo/plans", plan.datasetId + ".json"),
        JSON.stringify(plan, null, 2) + "\n",
        { mode: 0o600 },
      );
      console.log(
        JSON.stringify(
          {
            database: prepared.database,
            created: prepared.created,
            datasetId: plan.datasetId,
            mode: plan.mode,
            anchorOn: plan.anchorOn,
            status: "PREPARED",
            domainRecordsWrittenThisRun: 0,
            existingPresentationUnchanged: true,
          },
          null,
          2,
        ),
      );
    } finally {
      await client.end();
    }
    return;
  }
  if (command === "load") {
    const result = await runFoundation(process.env, bundle, flags.includes("--apply"));
    await mkdir(".local/demo/plans", { recursive: true, mode: 0o700 });
    const file = resolve(
      ".local/demo/plans",
      plan.datasetId +
        "-foundation-" +
        (flags.includes("--apply") ? "load" : "preview") +
        "-" +
        new Date().toISOString().replaceAll(/[:.]/g, "-") +
        ".json",
    );
    await writeFile(file, JSON.stringify(result, null, 2) + "\n", { mode: 0o600 });
    const { records, nativeRecords, ...summary } = result;
    console.log(
      JSON.stringify(
        { ...summary, recordDetails: file, applied: flags.includes("--apply") },
        null,
        2,
      ),
    );
    if (result.blocked) process.exitCode = 1;
    return;
  }
  if (command === "e2e-prepare") {
    const env = process.env as Env;
    assertE2EEnvironment(env);
    const r = await prepareDatabase(env, "e2e");
    console.log(JSON.stringify({ database: r.database, created: r.created, status: "READY" }));
    return;
  }
  throw new Error(
    "Use demo:audit, demo:baseline, demo:plan, demo:prepare, demo:load or demo:check. Refresh remains unavailable.",
  );
}
main().catch(() => {
  console.error(
    "Local demo preparation failed. Source records were preserved. Check local configuration, database ownership markers and snapshot contract; no reset is performed.",
  );
  process.exitCode = 1;
});
