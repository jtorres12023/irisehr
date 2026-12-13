import { createHash } from "node:crypto";
import { z } from "zod";
import { daySchema } from "../scheduling/calendar";
import { localDatabase, type Env, DEMO_DATABASE } from "./environment";
const key = z.string().regex(/^[a-z][a-z0-9-]{1,80}$/);
export const manifestSchema = z.strictObject({
  schemaVersion: z.literal(1),
  packId: key,
  packVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  status: z.enum(["CONTRACT_ONLY", "FOUNDATION_READY"]),
  timezone: z.literal("America/Boise"),
  defaultAnchor: daySchema,
  foundationFingerprint: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  scenarios: z
    .array(
      z.strictObject({
        key,
        phase: z.enum(["16.1B", "16.1C", "16.1D", "16.1E"]),
        dependsOn: z.array(key),
        recordKeys: z
          .array(z.strictObject({ table: z.string().regex(/^[A-Z][A-Za-z0-9]*$/), key }))
          .min(1),
      }),
    )
    .min(1),
  sources: z.array(
    z.strictObject({ id: key, url: z.url(), verifiedOn: daySchema, scope: z.string().min(3) }),
  ),
  chronology: z.strictObject({
    globalClockOverride: z.literal(false),
    rewriteExistingHistory: z.literal(false),
    actualLoadAuditTime: z.literal(true),
  }),
});
export type Manifest = z.infer<typeof manifestSchema>;
export const digest = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
export function validateManifest(value: unknown) {
  const m = manifestSchema.parse(value),
    keys = m.scenarios.map((s) => s.key);
  if (new Set(keys).size !== keys.length) throw new Error("Duplicate scenario key.");
  const records = new Set<string>();
  for (const s of m.scenarios) {
    for (const d of s.dependsOn)
      if (!keys.includes(d) || d === s.key)
        throw new Error("Unknown or self-referencing scenario dependency.");
    for (const r of s.recordKeys) {
      const k = `${r.table}:${r.key}`;
      if (records.has(k)) throw new Error("Duplicate reserved record key.");
      records.add(k);
    }
  }
  const seen = new Set<string>(),
    visiting = new Set<string>();
  function visit(k: string) {
    if (visiting.has(k)) throw new Error("Cyclic scenario dependencies.");
    if (seen.has(k)) return;
    visiting.add(k);
    for (const d of m.scenarios.find((s) => s.key === k)!.dependsOn) visit(d);
    visiting.delete(k);
    seen.add(k);
  }
  keys.forEach(visit);
  return m;
}
export function makePlan(
  m: Manifest,
  env: Env,
  mode: "FROZEN" | "ROLLING" = "FROZEN",
  anchor = m.defaultAnchor,
) {
  daySchema.parse(anchor);
  const identity = localDatabase(env.DIRECT_DATABASE_URL);
  identity.pathname = "/" + DEMO_DATABASE;
  const environmentFingerprint = digest({
      host: identity.hostname,
      port: identity.port || "5432",
      database: DEMO_DATABASE,
    }),
    snapshotId = `${mode.toLowerCase()}-${anchor}`,
    id = `demo-${digest({ pack: m.packId, version: m.packVersion, snapshotId }).slice(0, 28)}`;
  return {
    schemaVersion: 1,
    packId: m.packId,
    packVersion: m.packVersion,
    datasetId: id,
    snapshotId,
    mode,
    anchorOn: anchor,
    timezone: m.timezone,
    manifestFingerprint: digest(m),
    environmentFingerprint,
    target: { host: identity.hostname, port: identity.port || "5432", database: DEMO_DATABASE },
    status: "PREPARED",
    willCreateDomainRecords: false,
    willDeleteRecords: false,
    willRewriteHistory: false,
    records: m.scenarios.flatMap((s) =>
      s.recordKeys.map((r) => ({
        table: r.table,
        key: r.key,
        scenarioKey: s.key,
        id: `demo-${digest({ ...(m.status === "CONTRACT_ONLY" ? { dataset: id } : { pack: m.packId, snapshotId }), scenario: s.key, table: r.table, key: r.key }).slice(0, 32)}`,
        ownership: "RESERVED_NOT_CLAIMED_BY_PLAN",
      })),
    ),
    chronology: m.chronology,
  };
}
