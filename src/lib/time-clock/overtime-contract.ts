import { z } from "zod";
import { reviewFields } from "./review-contract";
export const WEEK_MS = 168 * 3600000;
export const HOUR_MS = 3600000;
export const overtimePolicyInput = z.strictObject({
  ...reviewFields,
  userId: z.string().min(1).max(200),
  version: z.number().int().nonnegative(),
  effectiveAt: z.iso.datetime({ offset: true }),
  anchorAt: z.iso.datetime({ offset: true }),
  timezone: z
    .string()
    .min(1)
    .max(100)
    .refine((s) => {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: s });
        return true;
      } catch {
        return false;
      }
    }, "Choose an IANA timezone."),
  employerName: z.string().trim().min(2).max(120),
  scopeConfirmed: z.boolean(),
  locationIds: z
    .array(z.string().min(1).max(200))
    .min(1)
    .max(500)
    .refine((a) => new Set(a).size === a.length),
  eligibility: z.enum(["ELIGIBLE", "EXEMPT", "UNKNOWN", "UNSUPPORTED"]),
  breakTreatment: z.enum(["PAID", "UNPAID", "UNREVIEWED"]),
  warningHours: z.number().int().min(1).max(40),
});
export function weekStart(instant: number, anchor: number) {
  return anchor + Math.floor((instant - anchor) / WEEK_MS) * WEEK_MS;
}
