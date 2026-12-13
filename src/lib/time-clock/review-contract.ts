import { z } from "zod";
import { localInstant, daySchema } from "../scheduling/calendar";
export const reviewFields = {
  operationKey: z.uuid(),
  reason: z.string().trim().min(3).max(1000),
  reviewed: z.literal(true),
};
export const rangeInput = z.strictObject({
  userId: z.string().min(1).max(200),
  from: daySchema,
  through: daySchema,
});
export const correctionInput = z.strictObject({
  ...reviewFields,
  userId: z.string().min(1).max(200),
  sessionId: z.string().max(200),
  supersedesId: z.string().max(200),
  locationId: z.string().min(1).max(200),
  timezone: z.string().min(1).max(100),
  startedAt: z.string().min(1).max(40),
  endedAt: z.string().min(1).max(40),
  breaks: z
    .array(
      z.strictObject({ startsAt: z.string().min(1).max(40), endsAt: z.string().min(1).max(40) }),
    )
    .max(20),
  basisFingerprint: z.string().length(64),
});
export const decisionInput = z.strictObject({
  ...reviewFields,
  correctionId: z.string().min(1).max(200),
  kind: z.enum(["APPROVED", "REJECTED", "WITHDRAWN", "ACKNOWLEDGED"]),
});
export const sheetCreateInput = rangeInput.extend(reviewFields);
export const sheetChangeInput = z.strictObject({
  ...reviewFields,
  sheetId: z.string().min(1).max(200),
  version: z.number().int().positive(),
  kind: z.enum(["SUBMIT", "APPROVE", "RETURN", "REOPEN"]),
  previewFingerprint: z.string().max(64),
});
export function reviewInstant(value: string, timezone: string) {
  if (/(Z|[+-]\d\d:\d\d)$/.test(value)) {
    z.iso.datetime({ offset: true }).parse(value);
    return new Date(value).toISOString();
  }
  return localInstant(value, timezone).toISOString();
}
export function correctedIntervals(
  d: {
    startedAt: string;
    endedAt: string;
    breaks: { startsAt: string; endsAt: string }[];
    timezone: string;
  },
  now: string,
) {
  const startedAt = reviewInstant(d.startedAt, d.timezone),
    endedAt = reviewInstant(d.endedAt, d.timezone),
    breaks = d.breaks.map((b) => ({
      startsAt: reviewInstant(b.startsAt, d.timezone),
      endsAt: reviewInstant(b.endsAt, d.timezone),
    }));
  if (
    endedAt <= startedAt ||
    endedAt > now ||
    Date.parse(endedAt) - Date.parse(startedAt) > 72 * 3600000
  )
    throw new Error("Use a completed shift of at most 72 hours, ending no later than now.");
  let last = startedAt;
  for (const b of breaks) {
    if (b.startsAt < last || b.endsAt <= b.startsAt || b.endsAt > endedAt)
      throw new Error(
        "Breaks must be ordered, non-overlapping and contained in the corrected shift.",
      );
    last = b.endsAt;
  }
  return { startedAt, endedAt, breaks };
}
