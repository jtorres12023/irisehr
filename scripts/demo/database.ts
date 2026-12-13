import { Client } from "pg";
import { spawnSync } from "node:child_process";
import {
  localPair,
  targetEnvironment,
  marker,
  localDatabase,
  type Env,
} from "../../src/lib/demo/environment";
export function runNode(args: string[], env: Env) {
  const r = spawnSync(process.execPath, args, {
    env: { ...process.env, ...env },
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  if (r.status !== 0)
    throw new Error(
      "Managed database migration/seed failed. No source database reset was performed.",
    );
  return r.stdout;
}
export async function prepareDatabase(base: Env, kind: "demo" | "e2e") {
  const env = targetEnvironment(base, kind),
    pair = localPair(env),
    name = pair.app.pathname.slice(1),
    adminUrl = new URL(pair.owner);
  adminUrl.pathname = "/postgres";
  const admin = new Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  let created = false;
  try {
    const role = await admin.query(
      "SELECT rolsuper,rolcreatedb FROM pg_roles WHERE rolname=current_user",
    );
    if (!role.rows[0]?.rolsuper && !role.rows[0]?.rolcreatedb)
      throw new Error("Local owner role lacks managed database creation access.");
    const exists = await admin.query(
      "SELECT shobj_description(oid,'pg_database') AS marker FROM pg_database WHERE datname=$1",
      [name],
    );
    if (exists.rows.length && exists.rows[0].marker !== marker(kind))
      throw new Error(
        "Reserved database already exists without the expected ownership marker; inspect it before adopting anything.",
      );
    if (!exists.rows.length) {
      await admin.query(`CREATE DATABASE "${name}"`);
      created = true;
      await admin.query(`COMMENT ON DATABASE "${name}" IS '${marker(kind)}'`);
    }
    await admin.query(`GRANT CONNECT ON DATABASE "${name}" TO iris_app`);
  } finally {
    await admin.end();
  }
  const owner = new Client({ connectionString: pair.owner.toString() });
  await owner.connect();
  try {
    await owner.query("GRANT USAGE ON SCHEMA public TO iris_app");
  } finally {
    await owner.end();
  }
  runNode(["node_modules/prisma/build/index.js", "migrate", "deploy"], env);
  if (kind === "e2e") runNode(["--import", "tsx", "prisma/seed.ts"], env);
  const app = new Client({ connectionString: pair.app.toString() });
  await app.connect();
  try {
    const r = await app.query(
      "SELECT current_database() AS database,rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user",
    );
    if (r.rows[0]?.database !== name || r.rows[0].rolsuper || r.rows[0].rolbypassrls)
      throw new Error("Managed runtime role does not enforce the expected database/RLS boundary.");
  } finally {
    await app.end();
  }
  return { env, created, database: name, marker: marker(kind) };
}
export function postgresEnv(raw: string) {
  const u = localDatabase(raw);
  return {
    ...process.env,
    PGHOST: u.hostname,
    PGPORT: u.port || "5432",
    PGDATABASE: u.pathname.slice(1),
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
  };
}
