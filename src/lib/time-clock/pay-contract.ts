import { z } from "zod";
import { formatInTimeZone } from "date-fns-tz";
import { daySchema, shiftDay } from "../scheduling/calendar";
import { reviewFields, reviewInstant } from "./review-contract";
export const payCodes = ["HOLIDAY", "SICK", "PTO", "UNPAID", "HOLIDAY_WORK_PREMIUM"] as const;
export const categoryInput = z.strictObject({
  ...reviewFields,
  code: z.enum(payCodes),
  version: z.number().int().nonnegative(),
  name: z.string().trim().min(2).max(80),
  payrollCode: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[A-Za-z0-9._-]+$/),
  active: z.boolean(),
  eligibility: z.enum(["ALL_ACTIVE", "SELECTED"]),
  eligibleUserIds: z
    .array(z.string().min(1).max(200))
    .max(500)
    .refine((a) => new Set(a).size === a.length, "Choose each employee once."),
});
export const holidayInput = z.strictObject({
  ...reviewFields,
  calendarCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9_-]{1,30}$/),
  day: daySchema,
  version: z.number().int().nonnegative(),
  name: z.string().trim().min(2).max(80),
  active: z.boolean(),
  defaultMinutes: z.number().int().min(1).max(1440),
  eligibleUserIds: z
    .array(z.string().min(1).max(200))
    .max(500)
    .refine((a) => new Set(a).size === a.length, "Choose each employee once."),
});
const entryBase = {
  ...reviewFields,
  userId: z.string().min(1).max(200),
  supersedesId: z.string().max(200),
  basisFingerprint: z.string().length(64),
};
export const payEntryInput = z.union([
  z.strictObject({
    ...entryBase,
    mode: z.literal("ENTRY"),
    categoryId: z.string().min(1).max(200),
    locationId: z.string().min(1).max(200),
    timezone: z.string().min(1).max(100),
    startedAt: z.string().min(1).max(40),
    endedAt: z.string().min(1).max(40),
    holidayId: z.string().max(200),
    leaveId: z.string().max(200),
    workedSourceKey: z.string().max(200),
  }),
  z
    .strictObject({ ...entryBase, mode: z.literal("VOID") })
    .refine((d) => !!d.supersedesId, "Choose an approved entry to void."),
]);
export const payDecisionInput = z.strictObject({
  ...reviewFields,
  entryId: z.string().min(1).max(200),
  kind: z.enum(["APPROVED", "REJECTED", "WITHDRAWN", "ACKNOWLEDGED"]),
});
export function payInterval(start: string, end: string, timezone: string, today: string) {
  const startedAt = reviewInstant(start, timezone),
    endedAt = reviewInstant(end, timezone),
    ms = Date.parse(endedAt) - Date.parse(startedAt),
    day = formatInTimeZone(startedAt, timezone, "yyyy-MM-dd");
  if (
    ms <= 0 ||
    ms > 1440 * 60000 ||
    ms % 60000 ||
    Date.parse(startedAt) % 60000 ||
    Date.parse(endedAt) % 60000
  )
    throw new Error("Use a positive whole-minute interval of up to 24 elapsed hours.");
  if (formatInTimeZone(new Date(Date.parse(endedAt) - 1), timezone, "yyyy-MM-dd") !== day)
    throw new Error(
      "An entry must fit one clinic date. Split multi-day leave into separate entries.",
    );
  if (day < shiftDay(today, -366) || day > shiftDay(today, 366))
    throw new Error("Choose an entry date within 366 days of today.");
  return { startedAt, endedAt, day, minutes: ms / 60000 };
}
