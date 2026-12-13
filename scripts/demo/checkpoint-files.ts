import { readFile } from "node:fs/promises";
import { resolve, isAbsolute } from "node:path";
import { createHash } from "node:crypto";
export type CheckpointFile = {
  path: string;
  sha256?: string;
  bytes?: number;
  missing?: boolean;
  declaredSha256?: string;
  integrityMatches?: boolean;
};
export async function verifyCheckpointFiles(folder: string, files: CheckpointFile[]) {
  if (!Array.isArray(files) || files.filter((f) => f.path === "database.dump").length !== 1)
    throw new Error("A checkpoint needs exactly one database archive.");
  const root = resolve(folder),
    seen = new Set<string>();
  for (const f of files) {
    if (!f.path || isAbsolute(f.path) || f.path.split(/[\\/]/).includes(".."))
      throw new Error("Checkpoint file path leaves its private folder.");
    const path = resolve(root, f.path);
    if (!path.startsWith(root + "/") || seen.has(path))
      throw new Error("Checkpoint file path is invalid or duplicated.");
    seen.add(path);
    if (
      f.missing ||
      f.integrityMatches === false ||
      !f.sha256 ||
      !/^[a-f0-9]{64}$/.test(f.sha256) ||
      (f.declaredSha256 && f.declaredSha256 !== f.sha256)
    )
      throw new Error("Checkpoint file metadata reports missing or mismatched evidence.");
    const bytes = await readFile(path);
    if (
      createHash("sha256").update(bytes).digest("hex") !== f.sha256 ||
      (f.bytes !== undefined && f.bytes !== bytes.length)
    )
      throw new Error("Checkpoint file hash or size mismatch.");
  }
  return {
    filesMatched: files.length,
    attachmentsMatched: files.filter((f) => f.path !== "database.dump").length,
  };
}
