import "dotenv/config";
import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { assertE2EEnvironment } from "../src/lib/demo/environment";
import { prepareDatabase } from "./demo/database";
async function main() {
  assertE2EEnvironment(process.env);
  await prepareDatabase(process.env, "e2e");
  const saved = new Map<string, string>();
  for (const p of ["next-env.d.ts", "tsconfig.json"]) saved.set(p, await readFile(p, "utf8"));
  let child: ReturnType<typeof spawn> | undefined,
    restored = false;
  async function restore() {
    if (restored) return;
    restored = true;
    for (const [p, body] of saved) {
      const current = await readFile(p, "utf8").catch(() => null);
      if (current === body) continue;
      if (p === "next-env.d.ts" && current?.includes(".next-e2e/")) await writeFile(p, body);
      if (p === "tsconfig.json" && current) {
        const original = JSON.parse(body),
          next = JSON.parse(current);
        next.include = next.include?.filter((v: string) => !v.includes(".next-e2e/"));
        if (JSON.stringify(next) === JSON.stringify(original)) await writeFile(p, body);
      }
    }
  }
  const stop = () => {
    child?.kill("SIGTERM");
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  try {
    await new Promise<void>((resolve, reject) => {
      child = spawn(
        process.execPath,
        ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", "3001"],
        { stdio: "inherit", env: process.env },
      );
      child.on("error", reject);
      child.on("exit", (code, signal) =>
        code === 0 || signal
          ? resolve()
          : reject(new Error("Isolated browser-test server stopped unexpectedly.")),
      );
    });
  } finally {
    process.removeListener("SIGTERM", stop);
    process.removeListener("SIGINT", stop);
    await restore();
  }
}
main().catch(() => {
  console.error(
    "Isolated browser-test server could not start; presentation data was not reset. Check reserved database markers and port 3001.",
  );
  process.exitCode = 1;
});
