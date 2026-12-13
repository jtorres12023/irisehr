import { z } from "zod";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { audit, authorize, can, type Context } from "./auth";
import { inPractice } from "./db";

const root = path.resolve(
  process.cwd(),
  process.env.IRIS_RUN_CONTEXT === "e2e"
    ? ".local/e2e/documents"
    : process.env.IRIS_RUN_CONTEXT === "demo"
      ? ".local/demo/documents"
      : process.env.IRIS_RUN_CONTEXT === "test"
        ? ".local/test/documents"
        : ".local/documents",
);
export function documentPath(storageKey: string) {
  const resolved = path.resolve(root, storageKey);
  if (!resolved.startsWith(root + path.sep)) throw new Error("Invalid document key.");
  return resolved;
}
export function fileType(bytes: Buffer) {
  if (bytes.subarray(0, 5).toString() === "%PDF-") return "application/pdf";
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
    return "image/png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  throw new Error("Only PDF, PNG, and JPEG documents are accepted.");
}
export const documentScopeSchema = z.discriminatedUnion("category", [
  z.strictObject({ category: z.literal("CLINICAL") }),
  z.strictObject({
    category: z.literal("INSURANCE"),
    insurancePolicyId: z.string().min(1).max(200),
    insurancePurpose: z.enum(["CARD_FRONT", "CARD_BACK", "BENEFITS", "AUTHORIZATION", "OTHER"]),
  }),
]);
export async function storeDocument(
  ctx: Context,
  patientId: string,
  file: File,
  scopeInput: unknown = { category: "CLINICAL" },
) {
  const scope = documentScopeSchema.parse(scopeInput);
  await authorize(ctx, scope.category === "INSURANCE" ? "insurance" : "chart");
  if (!file.size || file.size > 10 * 1024 * 1024) throw new Error("Choose a file up to 10 MB.");
  const bytes = Buffer.from(await file.arrayBuffer()),
    mimeType = fileType(bytes);
  const key = `${ctx.practiceId}/${randomUUID()}`;
  const location = documentPath(key);
  const name = file.name.replace(/[\x00-\x1f\x7f/\\]/g, "_").slice(0, 200) || "document";
  await mkdir(path.dirname(location), { recursive: true, mode: 0o700 });
  await writeFile(location, bytes, { flag: "wx", mode: 0o600 });
  try {
    return await inPractice(ctx.practiceId, async (tx) => {
      const patient = await tx.patient.findFirst({
        where: { id: patientId, practiceId: ctx.practiceId },
      });
      if (!patient) throw new Error("Patient not found.");
      if (
        scope.category === "INSURANCE" &&
        !(await tx.insurancePolicy.findFirst({
          where: { id: scope.insurancePolicyId, practiceId: ctx.practiceId, patientId },
        }))
      )
        throw new Error("Choose an insurance policy belonging to this patient.");
      const document = await tx.document.create({
        data: {
          practiceId: ctx.practiceId,
          patientId,
          ...scope,
          name,
          mimeType,
          size: bytes.length,
          storageKey: key,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        },
      });
      await tx.job.create({
        data: {
          practiceId: ctx.practiceId,
          kind: "SCAN_DOCUMENT",
          payload: { documentId: document.id },
        },
      });
      await audit(tx, ctx, "DOCUMENT_QUARANTINED", "Document", document.id);
      return document;
    });
  } catch (error) {
    await rm(location, { force: true });
    throw error;
  }
}
export async function verifiedDocument(document: { storageKey: string; sha256: string }) {
  const data = await readFile(documentPath(document.storageKey));
  if (createHash("sha256").update(data).digest("hex") !== document.sha256)
    throw new Error("Document integrity check failed.");
  return data;
}

export async function downloadableDocument(ctx: Context, id: string) {
  await authorize(ctx, "readInsurance");
  return inPractice(ctx.practiceId, (tx) =>
    tx.document.findFirst({
      where: {
        id,
        practiceId: ctx.practiceId,
        status: "CLEAN",
        ...(!can(ctx, "readChart") ? { category: "INSURANCE" } : {}),
      },
    }),
  );
}
