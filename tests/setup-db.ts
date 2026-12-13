import { makeClient } from "../src/lib/client";
import { execFileSync } from "node:child_process";
export default async function setup() {
  const ownerUrl = new URL(process.env.DIRECT_DATABASE_URL!);
  if (!["localhost", "127.0.0.1"].includes(ownerUrl.hostname))
    throw new Error("Integration tests require a local PostgreSQL instance.");
  ownerUrl.pathname = "/postgres";
  const owner = makeClient(ownerUrl.toString());
  const exists = await owner.$queryRaw<
    { exists: boolean }[]
  >`SELECT EXISTS(SELECT FROM pg_database WHERE datname='iris_test') AS exists`;
  if (!exists[0].exists) await owner.$executeRawUnsafe("CREATE DATABASE iris_test");
  await owner.$disconnect();
  ownerUrl.pathname = "/iris_test";
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], {
    env: { ...process.env, DIRECT_DATABASE_URL: ownerUrl.toString() },
    stdio: "pipe",
  });
}
