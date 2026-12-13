import { test, expect } from "@playwright/test";
import { execFileSync, spawnSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
test("managed server attests its database and refuses unauthenticated probes", async ({
  request,
}) => {
  expect((await request.get("/api/local/e2e")).status()).toBe(404);
  const r = await request.get("/api/local/e2e", {
    headers: { "x-iris-e2e-key": process.env.IRIS_E2E_KEY! },
  });
  expect(r.status()).toBe(200);
  expect(await r.json()).toEqual({
    context: "e2e",
    database: "iris_e2e",
    runId: process.env.IRIS_E2E_RUN_ID,
    storage: "e2e",
  });
  expect(r.headers()["cache-control"]).toContain("no-store");
});
test("helper subprocesses inherit isolation and cannot connect to presentation data", () => {
  const output = execFileSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--input-type=module",
      "-e",
      `import {makeClient} from './src/lib/client.ts';const db=makeClient(process.env.DIRECT_DATABASE_URL);const [row]=await db.$queryRawUnsafe('SELECT current_database() AS name');console.log(row.name);await db.$disconnect();const url=new URL(process.env.DATABASE_URL);url.pathname='/'+process.env.IRIS_PRESENTATION_DATABASE;try{makeClient(url.toString());process.exitCode=1;}catch{console.log('blocked');}`,
    ],
    { env: process.env, encoding: "utf8" },
  );
  expect(output.trim().split("\n")).toEqual(["iris_e2e", "blocked"]);
});
test("direct fixture invocation without managed context fails before writes", () => {
  const env = { ...process.env };
  delete env.IRIS_RUN_CONTEXT;
  const r = spawnSync(
    process.execPath,
    ["--import", "tsx", "tests/e2e/helpers/recall-fixture.ts"],
    { env, encoding: "utf8" },
  );
  expect(r.status).not.toBe(0);
  expect(r.stderr).toContain("Browser tests require");
});
test("browser uploads use the separate document root", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email address").fill("doctor@iris.test");
  await page.getByLabel("Password", { exact: true }).fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible();
  const bytes = Buffer.from("%PDF-1.7\nIsolation " + process.env.IRIS_E2E_RUN_ID + "\n%%EOF");
  const r = await page.request.post("/api/documents", {
    headers: { origin: process.env.APP_ORIGIN! },
    multipart: {
      patientId: "patient-emma",
      file: { name: "isolation.pdf", mimeType: "application/pdf", buffer: bytes },
    },
  });
  expect(r.status()).toBe(201);
  const files = await readdir(".local/e2e/documents", { recursive: true });
  let found = false;
  for (const file of files) {
    const data = await readFile(".local/e2e/documents/" + file).catch(() => null);
    if (data?.equals(bytes)) found = true;
  }
  expect(found).toBe(true);
});
