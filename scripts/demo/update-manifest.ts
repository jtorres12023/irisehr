// Authoring utility: updates reservations only. Never connects to a database.
import { readFile, writeFile } from "node:fs/promises";
import { foundationRecords, hash } from "../../src/lib/demo/foundation";
import { validateManifest } from "../../src/lib/demo/manifest";
const m = JSON.parse(await readFile("demo/practice-pack.v1.json", "utf8"));
m.packVersion = "1.1.0";
m.status = "FOUNDATION_READY";
const rows = foundationRecords(m.defaultAnchor, (table, key) => `${table}:${key}`);
const phases: Record<string, string[]> = {
  "practice-foundation": [],
  "staff-roster": ["practice-foundation"],
  "patient-roster": ["practice-foundation"],
  "calendar-foundation": ["staff-roster", "patient-roster"],
  "staff-planning": ["staff-roster"],
  "foundation-provenance": ["calendar-foundation", "staff-planning"],
};
m.scenarios = [
  ...Object.entries(phases).map(([key, dependsOn]) => ({
    key,
    phase: "16.1B",
    dependsOn,
    recordKeys: rows.filter((r) => r.scenario === key).map((r) => ({ table: r.table, key: r.key })),
  })),
  ...m.scenarios.filter((s: { phase: string }) => s.phase !== "16.1B"),
];
m.foundationFingerprint = hash(rows);
validateManifest(m);
await writeFile("demo/practice-pack.v1.1.json", JSON.stringify(m, null, 2) + "\n");
