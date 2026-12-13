import { z } from "zod";
import { daySchema } from "../scheduling/calendar";
import { reviewed, fingerprint } from "./reconciliation-contract";
export const periodCreateInput = z.strictObject({
  ...reviewed,
  name: z.string().trim().min(3).max(100),
  from: daySchema,
  through: daySchema,
});
export const periodIdentity = z.strictObject({
  periodId: z.string().min(1).max(200),
  version: z.number().int().positive(),
});
export const periodCaptureInput = periodIdentity.extend({
  ...reviewed,
  kind: z.enum(["SNAPSHOT", "CLOSE"]),
  previewFingerprint: fingerprint,
  acknowledgedExceptionKeys: z
    .array(fingerprint)
    .max(5000)
    .refine((v) => new Set(v).size === v.length, "Acknowledge each item once.")
    .transform((v) => [...v].sort()),
});
export const periodReopenInput = periodIdentity.extend(reviewed);
