import { z } from "zod";
import { daySchema } from "../scheduling/calendar";
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  local = z.string().max(16);
const base = {
  operationKey: z.uuid(),
  reason: z.string().trim().min(3).max(500),
  version: z.number().int().min(0),
};
export const shiftInput = z.strictObject({
  key: z.uuid(),
  staffId: z.string().min(1),
  functionId: z.string().min(1),
  locationId: z.string().min(1),
  start: local,
  end: local,
});
export type PlannedShift = z.infer<typeof shiftInput>;
export const planInput = z.discriminatedUnion("kind", [
  z.strictObject({
    ...base,
    kind: z.literal("TEMPLATE"),
    id: z.string().optional(),
    name: z.string().trim().min(2).max(80),
    functionId: z.string().min(1),
    locationId: z.string().min(1),
    weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    startTime: time,
    endTime: time,
    active: z.boolean(),
  }),
  z.strictObject({
    ...base,
    kind: z.literal("DRAFT"),
    weekOn: daySchema,
    shifts: z.array(shiftInput).max(200),
  }),
  z.strictObject({
    ...base,
    kind: z.literal("PUBLISH"),
    weekOn: daySchema,
    sourceFingerprint: z.string().length(64),
    reviewed: z.literal(true),
    warningsAcknowledged: z.boolean(),
  }),
  z.strictObject({
    ...base,
    kind: z.literal("AVAILABILITY"),
    id: z.string().optional(),
    staffId: z.string().min(1),
    start: local,
    end: local,
    availability: z.enum(["AVAILABLE", "UNAVAILABLE"]),
    cancelled: z.boolean(),
  }),
  z.strictObject({
    ...base,
    kind: z.literal("LEAVE_REQUEST"),
    staffId: z.string().min(1),
    start: local,
    end: local,
    note: z.string().trim().min(3).max(500),
  }),
  z.strictObject({
    ...base,
    kind: z.literal("LEAVE_DECISION"),
    id: z.string().min(1),
    decision: z.enum(["APPROVED", "REJECTED", "WITHDRAWN", "CANCELLED"]),
    sourceFingerprint: z.string().length(64),
    reviewed: z.literal(true),
    conflictsAcknowledged: z.boolean(),
  }),
]);
