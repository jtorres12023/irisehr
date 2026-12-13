import { z } from "zod";
import { daySchema } from "../scheduling/calendar";
const text = (n: number) => z.string().trim().max(n),
  id = text(200).min(1),
  clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  optionalDay = z.union([z.literal(""), daySchema]);
export const preferenceInput = z
  .strictObject({
    fromOn: daySchema,
    throughOn: daySchema,
    weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    start: clock,
    end: clock,
    duration: z.number().int().min(10).max(180),
    providerId: text(200),
    locationId: text(200),
    targetAppointmentId: text(200),
  })
  .superRefine((d, c) => {
    if (
      d.fromOn > d.throughOn ||
      d.start >= d.end ||
      new Set(d.weekdays).size !== d.weekdays.length
    )
      c.addIssue({
        code: "custom",
        message: "Review the date range, daily window and distinct weekdays.",
      });
  });
export type Preferences = z.infer<typeof preferenceInput>;
const base = {
  operationKey: z.uuid(),
  patientId: id,
  recordId: text(200),
  version: z.number().int().nonnegative(),
  basisFingerprint: z.string().length(64),
  reason: text(2000).min(3),
  reviewed: z.literal(true),
};
export const entryInput = z.strictObject({
  ...base,
  action: z.enum(["CREATE", "UPDATE", "REVIEW_SOURCE", "CLOSE", "REOPEN"]),
  kind: z.enum(["RECALL", "WAITLIST"]),
  label: text(160).min(3),
  preferences: preferenceInput,
  carePlanId: text(200),
  sourceFingerprint: z.string().max(64),
});
export const contactInput = z.strictObject({
  ...base,
  recordId: id,
  channel: z.enum(["PHONE", "IN_PERSON", "OTHER"]),
  outcome: z.enum(["REACHED", "NO_ANSWER", "LEFT_MESSAGE", "DECLINED", "CALLBACK_REQUESTED"]),
  nextOn: optionalDay,
});
export const openingInput = z.strictObject({
  providerId: id,
  locationId: id,
  localStartsAt: text(40).min(16),
  minutes: z.coerce.number().int().min(10).max(180),
  cancellationId: text(200),
});
export const bookInput = z.strictObject({
  ...base,
  recordId: id,
  opening: openingInput,
  openingFingerprint: z.string().length(64),
  patientConfirmed: z.literal(true),
});
export type Opening = z.infer<typeof openingInput>;
export const snapshotAppointment = (a: {
  id: string;
  patientId: string;
  version: number;
  status: string;
  providerId: string;
  locationId: string;
  startsAt: Date;
  endsAt: Date;
}) => ({
  id: a.id,
  patientId: a.patientId,
  version: a.version,
  status: a.status,
  providerId: a.providerId,
  locationId: a.locationId,
  startsAt: a.startsAt.toISOString(),
  endsAt: a.endsAt.toISOString(),
});
