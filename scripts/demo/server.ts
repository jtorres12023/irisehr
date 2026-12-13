import "dotenv/config";
import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { Client } from "pg";
import {
  DEMO_ORIGIN,
  assertDemoEnvironment,
  targetEnvironment,
  localPair,
  marker,
} from "../../src/lib/demo/environment";
let startupHelp =
  "Check .env (copy .env.example if missing), synthetic mode, and separate local runtime/owner database URLs.";
async function main() {
  const env = { ...targetEnvironment(process.env, "demo"), APP_ORIGIN: DEMO_ORIGIN };
  assertDemoEnvironment(env);
  const { owner } = localPair(env),
    client = new Client({ connectionString: owner.toString() });
  startupHelp =
    "Run npm run db:local, then complete the demo database setup in docs/fresh-checkout.md. The local PostgreSQL server and iris_demo database must exist.";
  await client.connect();
  try {
    const {
      rows: [row],
    } = await client.query(
      "SELECT shobj_description(oid,'pg_database') AS marker FROM pg_database WHERE datname=current_database()",
    );
    startupHelp =
      "iris_demo must have its managed ownership marker. Run npm run demo:prepare for a new demo; an unrelated existing database will not be adopted or reset.";
    if (row.marker !== marker("demo")) throw new Error("Unknown demo database.");
    startupHelp =
      "Run npm run demo:prepare and load the seed packs in docs/fresh-checkout.md. Exactly one loaded foundation snapshot is required.";
    const { rows: datasets } = await client.query(
      'SELECT d.id,d."anchorOn"::text AS anchor,d.mode FROM "DemoDataset" d WHERE d."packId"=$1 AND EXISTS(SELECT FROM "DemoOwnedRecord" r WHERE r."datasetId"=d.id)',
      ["iris-realistic-practice"],
    );
    if (datasets.length !== 1)
      throw new Error("Load exactly one foundation snapshot before starting the demo.");
    Object.assign(env, { IRIS_DEMO_ANCHOR: datasets[0].anchor, IRIS_DEMO_MODE: datasets[0].mode });
  } finally {
    await client.end();
  }
  startupHelp = "Check that tsconfig.json is present and project files are readable.";
  const saved = new Map<string, string>();
  for (const file of ["next-env.d.ts", "tsconfig.json"]) {
    try {
      saved.set(file, await readFile(file, "utf8"));
    } catch (error) {
      // Next generates this ignored file on the first launch after cloning.
      if (file !== "next-env.d.ts" || (error as NodeJS.ErrnoException).code !== "ENOENT")
        throw error;
    }
  }
  startupHelp =
    "Check the Next.js output above, installed dependencies (npm ci and npm run db:generate), and whether port 3002 is already in use.";
  const child = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", "3002"],
    { stdio: "inherit", env: { ...process.env, ...env } },
  );
  const stop = () => {
    child.kill("SIGTERM");
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  try {
    await new Promise<void>((resolve, reject) => {
      child.on("error", reject);
      child.on("exit", (code, signal) =>
        code === 0 || signal ? resolve() : reject(new Error("Demo server stopped.")),
      );
    });
  } finally {
    process.removeListener("SIGTERM", stop);
    process.removeListener("SIGINT", stop);
    for (const [file, body] of saved) {
      const current = await readFile(file, "utf8");
      if (current === body) continue;
      if (file === "next-env.d.ts" && current.includes(".next-demo/")) await writeFile(file, body);
      if (file === "tsconfig.json") {
        const original = JSON.parse(body),
          next = JSON.parse(current);
        next.include = next.include?.filter((v: string) => !v.includes(".next-demo/"));
        if (JSON.stringify(next) === JSON.stringify(original)) await writeFile(file, body);
      }
    }
  }
}
main().catch(() => {
  // Do not print raw database errors: they can contain connection credentials.
  console.error(`Demo preview could not start. ${startupHelp}`);
  process.exitCode = 1;
});
