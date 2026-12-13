import { z } from "zod";
import { daySchema } from "../scheduling/calendar";
const common = {
  id: z.string().optional(),
  version: z.number().int().min(0),
  operationKey: z.uuid(),
  reason: z.string().trim().min(3).max(500),
};
const reviewed = {
  date: daySchema,
  sourceFingerprint: z.string().length(64),
  reviewed: z.literal(true),
};
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const capacityInput = z.discriminatedUnion("kind", [
  z.strictObject({
    ...common,
    ...reviewed,
    kind: z.literal("TEAM"),
    coverageId: z.string().min(1),
    providerId: z.string().nullable(),
  }),
  z.strictObject({
    ...common,
    ...reviewed,
    kind: z.literal("BREAK"),
    coverageId: z.string().min(1),
    reliefId: z.string().nullable(),
    start: z.string().max(16),
    end: z.string().max(16),
    cancelled: z.boolean(),
    uncoveredAcknowledged: z.boolean(),
  }),
  z.strictObject({
    ...common,
    kind: z.literal("TARGET"),
    functionId: z.string().min(1),
    locationId: z.string().min(1),
    weekday: z.number().int().min(0).max(6),
    startTime: time,
    endTime: time,
    minimum: z.number().int().min(1).max(20),
    active: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal("HANDOFF"),
    operationKey: z.uuid(),
    reason: z.string().trim().min(3).max(500),
    reviewed: z.literal(true),
    from: z.string(),
    to: z.string(),
    visibility: z.enum(["CLINICAL", "OPERATIONS"]),
    tasks: z
      .array(z.strictObject({ id: z.string().min(1), version: z.number().int().min(1) }))
      .min(1)
      .max(25),
  }),
]);
