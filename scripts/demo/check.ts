import { ownershipExpectations } from "../../src/lib/demo/ownership";
import { Client } from "pg";
import { localPair, targetEnvironment, marker, type Env } from "../../src/lib/demo/environment";
export async function checkDataset(base: Env, datasetId: string) {
  const env = targetEnvironment(base, "demo"),
    { owner } = localPair(env),
    client = new Client({ connectionString: owner.toString() });
  await client.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await client.query("SET LOCAL TIME ZONE 'UTC'");
    const {
      rows: [db],
    } = await client.query(
      "SELECT shobj_description(oid,'pg_database') AS marker FROM pg_database WHERE datname=current_database()",
    );
    if (db.marker !== marker("demo")) throw new Error("Demo database ownership marker is missing.");
    const { rows: datasets } = await client.query(
      'SELECT id,"packId","packVersion","snapshotId",mode,"anchorOn",timezone,"manifestFingerprint","environmentFingerprint" FROM "DemoDataset" ORDER BY "createdAt"',
    );
    const { rows: owned } = await client.query(
      'SELECT * FROM "DemoOwnedRecord" ORDER BY "tableName","recordId"',
    );
    const { rows: advances } = await client.query(
      'SELECT * FROM "DemoRecordAdvance" ORDER BY revision',
    );
    const expected = ownershipExpectations(owned, advances);
    const { rows: tables } = await client.query(
        "SELECT tablename AS name FROM pg_tables WHERE schemaname='public' ORDER BY tablename",
      ),
      names = new Set(tables.map((t) => t.name)),
      records = [];
    for (const r of owned) {
      if (
        !names.has(r.tableName) ||
        ["DemoDataset", "DemoOwnedRecord", "DemoRecordAdvance", "_prisma_migrations"].includes(
          r.tableName,
        )
      )
        throw new Error("Ownership registry contains an unsupported table.");
      const {
        rows: [pk],
      } = await client.query(
        "SELECT array_agg(a.attname::text ORDER BY a.attname) AS keys FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey) WHERE i.indrelid=$1::regclass AND i.indisprimary",
        ['public."' + r.tableName.replaceAll('"', '""') + '"'],
      );
      const key = r.recordKey;
      if (
        !key ||
        Array.isArray(key) ||
        typeof key !== "object" ||
        JSON.stringify(Object.keys(key).sort()) !== JSON.stringify(pk.keys) ||
        Object.values(key).some((v) => !["string", "number", "boolean"].includes(typeof v))
      )
        throw new Error("Ownership registry key does not match the table primary key.");
      const where = pk.keys
        .map((k: string, i: number) => `"${k.replaceAll('"', '""')}"::text=$${i + 1}`)
        .join(" AND ");
      const {
        rows: [row],
      } = await client.query(
        `SELECT encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') AS fingerprint FROM public."${r.tableName.replaceAll('"', '""')}" t WHERE ${where}`,
        pk.keys.map((k: string) => String(key[k])),
      );
      records.push({
        table: r.tableName,
        recordId: r.recordId,
        scenarioKey: r.scenarioKey,
        status: !row
          ? "MISSING"
          : row.fingerprint === expected.get(r.id)
            ? expected.get(r.id) === r.seedFingerprint
              ? "OWNED_UNCHANGED"
              : "OWNED_ADVANCED"
            : "CHANGED_PRESERVE",
      });
    }
    const populations = [];
    for (const { name } of tables) {
      if (
        ["DemoDataset", "DemoOwnedRecord", "DemoRecordAdvance", "_prisma_migrations"].includes(name)
      )
        continue;
      const {
        rows: [r],
      } = await client.query(
        `SELECT COUNT(*)::integer AS count FROM public."${name.replaceAll('"', '""')}"`,
      );
      if (r.count) populations.push({ table: name, rows: r.count });
    }
    await client.query("COMMIT");
    return {
      schemaVersion: 1,
      database: "iris_demo",
      contractPrepared: datasets.some((d) => d.id === datasetId),
      datasets,
      registeredRecords: records,
      domainPopulations: populations,
      unknownOrUnclaimedRows:
        populations.reduce((n, p) => n + p.rows, 0) -
        records.filter((r) => r.status !== "MISSING").length,
      destructiveActions: [],
      loadAvailable: true,
      refreshAvailable: false,
    };
  } finally {
    await client.end();
  }
}
