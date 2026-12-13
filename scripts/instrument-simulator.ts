import "dotenv/config";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createHash } from "node:crypto";
import { simulatedResult, simulatedObjectiveResult } from "../src/lib/instruments/adapters";
import { enqueueResult, flushResults } from "../src/lib/instruments/connector";
if (process.env.APP_MODE !== "synthetic")
  throw new Error("This simulator requires APP_MODE=synthetic.");
const args = process.argv.slice(2);
if (args.some((arg) => !["--enqueue", "--flush"].includes(arg)))
  throw new Error("Use --enqueue, --flush, or both.");
const connectionId = process.env.IRIS_CONNECTION_ID || "";
if (!connectionId)
  throw new Error("Set IRIS_CONNECTION_ID to the registered simulator connection ID.");
const root = path.resolve(
  ".local/instrument-spool",
  createHash("sha256").update(connectionId).digest("hex").slice(0, 24),
);
if (!args.length || args.includes("--enqueue")) {
  await enqueueResult(
    root,
    (process.env.IRIS_SIMULATION_STAGE === "OBJECTIVE"
      ? simulatedObjectiveResult
      : simulatedResult)(
      `sim-${randomUUID()}`,
      process.env.IRIS_SOURCE_PATIENT_ID || "SYNTHETIC-001",
    ),
    connectionId,
  );
  console.log(
    "Queued one synthetic refraction result. Patient information and credentials are not logged.",
  );
}
if (!args.length || args.includes("--flush")) {
  try {
    const result = await flushResults(
      root,
      process.env.IRIS_INGEST_URL ||
        `${process.env.APP_ORIGIN || "http://127.0.0.1:3000"}/api/v1/instrument-results`,
      process.env.IRIS_CONNECTOR_TOKEN || "",
      connectionId,
    );
    console.log(
      `Delivery complete: ${result.delivered} confirmed, ${result.rejected} moved to rejected.`,
    );
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Delivery not confirmed; results remain queued.",
    );
    process.exitCode = 1;
  }
}
