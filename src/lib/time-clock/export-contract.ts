import { z } from "zod";
import { daySchema } from "../scheduling/calendar";
import { reviewFields } from "./review-contract";
export const timeReportInput = z.strictObject({
  from: daySchema,
  through: daySchema,
  timezone: z.string().min(1).max(100),
  employeeIds: z
    .array(z.string().min(1).max(200))
    .min(1)
    .max(25)
    .refine((a) => new Set(a).size === a.length, "Select each employee once.")
    .transform((a) => [...a].sort()),
});
export const timeExportInput = timeReportInput.extend({
  ...reviewFields,
  previewFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  supersedesId: z.string().max(200),
});
export type TimeReportInput = z.infer<typeof timeReportInput>;
export class TimeExportNotFoundError extends Error {}
