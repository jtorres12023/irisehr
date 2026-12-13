import { assertE2EEnvironment, E2E_ORIGIN } from "../../src/lib/demo/environment";
export default async function setup() {
  assertE2EEnvironment(process.env);
  const r = await fetch(E2E_ORIGIN + "/api/local/e2e", {
    headers: { "x-iris-e2e-key": process.env.IRIS_E2E_KEY! },
  });
  if (!r.ok)
    throw new Error("Browser-test server attestation failed; no browser fixtures will run.");
  const body = await r.json();
  if (
    body.database !== "iris_e2e" ||
    body.runId !== process.env.IRIS_E2E_RUN_ID ||
    body.context !== "e2e" ||
    body.storage !== "e2e"
  )
    throw new Error("Browser-test server identity did not match the isolated database and run.");
}
