import { z } from "zod";
export const accountKinds = ["ASSET", "LIABILITY", "EQUITY", "REVENUE", "EXPENSE"] as const;
export type AccountKind = (typeof accountKinds)[number];
export const sourceKinds = ["BILLING_OPERATION", "INVENTORY_RECEIPT", "OPTICAL_EVENT"] as const;
export const sourceInput = z.strictObject({
  sourceKind: z.enum(sourceKinds),
  sourceId: z.string().min(1).max(200),
});
const base = {
  operationKey: z.uuid(),
  reason: z.string().trim().min(3).max(1000),
  reviewed: z.literal(true),
};
export const initializeInput = z.strictObject(base);
export const accountInput = z.strictObject({
  ...base,
  id: z.string().max(200),
  version: z.number().int().min(0),
  code: z.string().regex(/^[A-Z0-9][A-Z0-9-]{1,19}$/),
  name: z.string().trim().min(2).max(120),
  kind: z.enum(accountKinds),
  active: z.boolean(),
});
export const mappingInput = z.strictObject({
  ...base,
  sourceClass: z.string().min(1).max(80),
  version: z.number().int().min(0),
  debitAccountId: z.string().min(1).max(200),
  creditAccountId: z.string().min(1).max(200),
});
export const postInput = sourceInput.extend({
  ...base,
  previewFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
});
export const adapterVersion = 1;
export class AccountingAccessError extends Error {}
export class AccountingNotFoundError extends Error {}
export function cents(n: number) {
  if (!Number.isSafeInteger(n) || Math.abs(n) > 9000000000000)
    throw new Error("Accounting amount exceeds the supported exact-cent range.");
  return n;
}
