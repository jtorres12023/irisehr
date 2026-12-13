import "dotenv/config";
import { readFile } from "node:fs/promises";
import { makeClient } from "../src/lib/client";
import { demoMaintenanceEnvironment } from "./demo/maintenance";
import { timestampReviewSchema, investigateRevisionTimeTx } from "../src/lib/timestamp-evidence";
import { marker } from "../src/lib/demo/environment";
const file = process.argv[2],
  apply = process.argv[3] === "--apply";
if (!file || process.argv.length > 4 || (process.argv[3] && !apply))
  throw new Error(
    "Use: tsx scripts/timestamp-review.ts private-review.json [--apply]. Preview is the default; target is only marked iris_demo.",
  );
const env = demoMaintenanceEnvironment(process.env),
  owner = makeClient(env.DIRECT_DATABASE_URL);
try {
  const [identity] = await owner.$queryRaw<
    { database: string; marker: string }[]
  >`SELECT current_database() AS database,shobj_description(oid,'pg_database') AS marker FROM pg_database WHERE datname=current_database()`;
  if (identity.database !== "iris_demo" || identity.marker !== marker("demo"))
    throw new Error("Marked demo required.");
  const input = JSON.parse(await readFile(file, "utf8")),
    items = (Array.isArray(input) ? input : [input]).map((x) => timestampReviewSchema.parse(x));
  const results = await owner.$transaction(
    async (tx) => {
      const out = [];
      for (const item of items) out.push(await investigateRevisionTimeTx(tx, item, apply));
      return out;
    },
    { timeout: 30000 },
  );
  console.log(
    JSON.stringify({ database: "iris_demo", apply, results, originalRowsChanged: false }, null, 2),
  );
} finally {
  await owner.$disconnect();
}
