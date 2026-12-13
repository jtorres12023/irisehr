import { timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { assertE2EEnvironment, marker } from "@/lib/demo/environment";
export async function GET(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  if (process.env.IRIS_RUN_CONTEXT !== "e2e" || !process.env.IRIS_E2E_KEY)
    return new Response("Not found", { status: 404, headers });
  const expected = Buffer.from(process.env.IRIS_E2E_KEY),
    actual = Buffer.from(request.headers.get("x-iris-e2e-key") ?? "");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
    return new Response("Not found", { status: 404, headers });
  assertE2EEnvironment(process.env);
  const [row] = await db.$queryRaw<
    { database: string; marker: string; rolsuper: boolean; rolbypassrls: boolean }[]
  >`SELECT current_database() AS database,shobj_description(d.oid,'pg_database') AS marker,r.rolsuper,r.rolbypassrls FROM pg_database d JOIN pg_roles r ON r.rolname=current_user WHERE d.datname=current_database()`;
  if (
    !row ||
    row.database !== "iris_e2e" ||
    row.marker !== marker("e2e") ||
    row.rolsuper ||
    row.rolbypassrls
  )
    return new Response("Test environment unavailable", { status: 503, headers });
  return Response.json(
    { context: "e2e", database: row.database, runId: process.env.IRIS_E2E_RUN_ID, storage: "e2e" },
    { headers },
  );
}
