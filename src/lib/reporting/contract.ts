import { z } from "zod";
import { fromZonedTime } from "date-fns-tz";
import { daySchema, shiftDay } from "../scheduling/calendar";
export const reportInput = z.strictObject({
  operationKey: z.uuid(),
  reviewedTimezone: z.string().min(1).max(100),
  registryFingerprint: z.string().length(64),
  title: z.string().trim().min(3).max(120),
  from: daySchema,
  through: daySchema,
  location: z.string().max(200),
  provider: z.string().max(200),
  metrics: z
    .array(z.string().min(1).max(100))
    .min(1)
    .max(16)
    .refine((ids) => new Set(ids).size === ids.length, "Select each metric once.")
    .transform((ids) => [...ids].sort()),
  reviewed: z.literal(true),
});
export function clinicWindow(from: string, through: string, timezone: string) {
  daySchema.parse(from);
  daySchema.parse(through);
  const days = (+new Date(through + "T12:00Z") - +new Date(from + "T12:00Z")) / 86400000 + 1;
  if (days < 1 || days > 366) throw new Error("Choose an inclusive date range of 1–366 days.");
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format();
  } catch {
    throw new Error("Practice timezone is unavailable.");
  }
  const start = fromZonedTime(from + "T00:00:00", timezone),
    end = fromZonedTime(shiftDay(through, 1) + "T00:00:00", timezone);
  if (!Number.isFinite(+start) || !Number.isFinite(+end) || end <= start)
    throw new Error("Clinic-date boundaries are invalid for this timezone.");
  return {
    from,
    through,
    timezone,
    start: start.toISOString(),
    endExclusive: end.toISOString(),
    days,
  };
}
export class ReportAccessError extends Error {}
export class ReportNotFoundError extends Error {}
