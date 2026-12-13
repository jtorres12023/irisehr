import { z } from "zod";
import { parse } from "csv-parse/sync";
import { createHash } from "node:crypto";
import { daySchema } from "../scheduling/calendar";
import { cents } from "./contract";
export const reviewed = {
  operationKey: z.uuid(),
  reason: z.string().trim().min(3).max(1000),
  reviewed: z.literal(true),
};
export const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
export const reconciliationInput = z.strictObject({
  ...reviewed,
  from: daySchema,
  through: daySchema,
  kind: z.enum(["RECONCILIATION", "DAY_CHECK"]),
  previewFingerprint: fingerprint,
});
export const statementInput = z.strictObject({
  accountId: z.string().min(1).max(200),
  reference: z.string().trim().min(3).max(100),
  from: daySchema,
  through: daySchema,
  opening: z.string().max(30),
  closing: z.string().max(30),
  csv: z.string().min(1).max(262144),
});
export const importStatementInput = statementInput.extend({
  ...reviewed,
  previewFingerprint: fingerprint,
});
export const matchInput = z.strictObject({
  ...reviewed,
  lineId: z.string().min(1).max(200),
  version: z.number().int().min(0),
  journalLineIds: z
    .array(z.string().min(1).max(200))
    .min(1)
    .max(100)
    .refine((v) => new Set(v).size === v.length, "Choose each journal line once.")
    .transform((v) => [...v].sort()),
  previewFingerprint: fingerprint,
});
export const matchPreviewInput = matchInput.omit({
  operationKey: true,
  reason: true,
  reviewed: true,
  previewFingerprint: true,
});
export const unmatchInput = z.strictObject({
  ...reviewed,
  lineId: z.string().min(1).max(200),
  version: z.number().int().positive(),
});
export const exceptionReviewInput = z.strictObject({
  ...reviewed,
  runId: z.string().min(1).max(200),
  exceptionKey: z.string().min(1).max(200),
  evidenceFingerprint: fingerprint,
  disposition: z.enum(["FOLLOW_UP", "TIMING_ACKNOWLEDGED"]),
  assigneeId: z.string().min(1).max(200),
  dueOn: daySchema,
});
export function signedMoney(value: string) {
  if (!/^-?\d{1,11}(?:\.\d{1,2})?$/.test(value))
    throw new Error("Use signed USD decimals without symbols, separators or exponent notation.");
  const negative = value.startsWith("-"),
    [whole, fraction = ""] = value.replace(/^-/, "").split(".");
  return cents(
    Number((BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"))) * (negative ? -1n : 1n)),
  );
}
export function parseStatement(input: z.infer<typeof statementInput>) {
  const d = statementInput.parse(input);
  if (Buffer.byteLength(d.csv, "utf8") > 262144) throw new Error("CSV is limited to 256 KiB.");
  let raw: string[][];
  try {
    raw = parse(d.csv, { bom: true, skip_empty_lines: true, max_record_size: 2000 }) as string[][];
  } catch {
    throw new Error(
      "CSV is malformed. Use transaction_id,date,description,amount with valid CSV quoting.",
    );
  }
  if (raw[0]?.join(",") !== "transaction_id,date,description,amount")
    throw new Error("CSV headers must be transaction_id,date,description,amount in that order.");
  if (raw.length < 2 || raw.length > 501) throw new Error("Import 1–500 statement rows.");
  const ids = new Set<string>();
  const rows = raw.slice(1).map((r, i) => {
    const transactionId = r[0]?.trim() || "",
      postedOn = r[1]?.trim() || "",
      description = r[2]?.trim() || "";
    if (
      r.length !== 4 ||
      !transactionId ||
      transactionId.length > 100 ||
      /[\x00-\x1f]/.test(transactionId) ||
      ids.has(transactionId)
    )
      throw new Error(`Row ${i + 2}: transaction IDs must be unique, stable and 1–100 characters.`);
    ids.add(transactionId);
    daySchema.parse(postedOn);
    if (
      postedOn < d.from ||
      postedOn > d.through ||
      description.length > 240 ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(description)
    )
      throw new Error(
        `Row ${i + 2}: date or description is outside the supported statement bounds.`,
      );
    const amountMinor = signedMoney(r[3].trim());
    if (!amountMinor) throw new Error(`Row ${i + 2}: zero-amount rows are unsupported.`);
    return { transactionId, postedOn, description, amountMinor };
  });
  const openingMinor = signedMoney(d.opening),
    closingMinor = signedMoney(d.closing),
    changeMinor = cents(rows.reduce((n, r) => n + r.amountMinor, 0));
  if (cents(openingMinor + changeMinor) !== closingMinor)
    throw new Error(
      "Opening plus signed transactions must equal closing. Correct the CSV or balances before import.",
    );
  const semanticHash = createHash("sha256")
    .update(
      JSON.stringify({
        accountId: d.accountId,
        from: d.from,
        through: d.through,
        openingMinor,
        closingMinor,
        rows: [...rows].sort((a, b) => a.transactionId.localeCompare(b.transactionId)),
      }),
    )
    .digest("hex");
  return {
    rows,
    openingMinor,
    closingMinor,
    changeMinor,
    semanticHash,
    contentHash: createHash("sha256").update(d.csv).digest("hex"),
  };
}
