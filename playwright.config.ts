import { defineConfig } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import "dotenv/config";
import { targetEnvironment, assertE2EEnvironment, E2E_ORIGIN } from "./src/lib/demo/environment";
const env = targetEnvironment(process.env, "e2e");
env.IRIS_E2E_RUN_ID = process.env.IRIS_E2E_RUN_ID || randomUUID();
env.IRIS_E2E_KEY = process.env.IRIS_E2E_KEY || randomBytes(32).toString("hex");
assertE2EEnvironment(env);
Object.assign(process.env, env);
export default defineConfig({
  testDir: "./tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  timeout: 60000,
  use: {
    channel: process.env.PLAYWRIGHT_CHANNEL || "chrome",
    baseURL: E2E_ORIGIN,
    trace: "retain-on-failure",
  },
  webServer: {
    command: "node --import tsx scripts/e2e-server.ts",
    url: E2E_ORIGIN + "/login",
    env: env as Record<string, string>,
    reuseExistingServer: false,
    gracefulShutdown: { signal: "SIGTERM", timeout: 10000 },
    timeout: 120000,
  },
});
