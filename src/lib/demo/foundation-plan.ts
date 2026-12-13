import { foundationRecords, hash } from "./foundation";
import { makePlan, validateManifest, type Manifest } from "./manifest";
import type { Env } from "./environment";
export function foundationBundle(
  base: Manifest,
  env: Env,
  mode: "FROZEN" | "ROLLING" = "FROZEN",
  anchor = base.defaultAnchor,
) {
  if (
    base.status !== "FOUNDATION_READY" ||
    base.foundationFingerprint !==
      hash(foundationRecords(base.defaultAnchor, (t, k) => `${t}:${k}`))
  )
    throw new Error(
      "Foundation content differs from the versioned manifest. Create a reviewed pack revision.",
    );
  const logical = foundationRecords(anchor, (t, k) => `${t}:${k}`);
  const manifest = validateManifest({
    ...base,
    foundationFingerprint: hash(logical),
    scenarios: base.scenarios.map((s) =>
      s.phase === "16.1B"
        ? {
            ...s,
            recordKeys: logical
              .filter((r) => r.scenario === s.key)
              .map((r) => ({ table: r.table, key: r.key })),
          }
        : s,
    ),
  });
  const plan = makePlan(manifest, env, mode, anchor);
  const refs = new Map(plan.records.map((r) => [r.table + ":" + r.key, r.id]));
  const records = foundationRecords(anchor, (t, k) => {
    const id = refs.get(t + ":" + k);
    if (!id) throw new Error("Missing foundation reservation.");
    return id;
  });
  if (
    records.length !==
    plan.records.filter(
      (r) => manifest.scenarios.find((s) => s.key === r.scenarioKey)?.phase === "16.1B",
    ).length
  )
    throw new Error("Foundation reservations do not match the authored records.");
  return { manifest, plan, records, contentFingerprint: hash(records) };
}
export type FoundationBundle = ReturnType<typeof foundationBundle>;
