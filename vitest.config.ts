import { defineConfig } from "vitest/config";
import { config } from "dotenv";
import { fileURLToPath } from "node:url";
config();
function testUrl(raw: string) {
  const url = new URL(raw);
  url.pathname = "/iris_test";
  return url.toString();
}
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    globalSetup: ["./tests/setup-db.ts"],
    fileParallelism: false,
    env: {
      DATABASE_URL: testUrl(process.env.DATABASE_URL!),
      DIRECT_DATABASE_URL: testUrl(process.env.DIRECT_DATABASE_URL!),
      APP_MODE: "synthetic",
      IRIS_RUN_CONTEXT: "test",
    },
    testTimeout: 20000,
  },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
});
