import { z } from "zod";
const common = {
  id: z.string().max(100).optional(),
  version: z.number().int().min(0),
  operationKey: z.uuid(),
  reason: z.string().trim().min(3).max(500),
};
export const staffingInput = z.discriminatedUnion("kind", [
  z.strictObject({
    ...common,
    kind: z.literal("PROFILE"),
    displayName: z.string().trim().min(2).max(100),
    userId: z.string().max(100).nullable(),
    active: z.boolean(),
    functionIds: z.array(z.string()).max(50),
    locationIds: z.array(z.string()).max(50),
  }),
  z.strictObject({
    ...common,
    kind: z.literal("FUNCTION"),
    name: z.string().trim().min(2).max(80),
    active: z.boolean(),
  }),
  z.strictObject({
    ...common,
    kind: z.literal("COVERAGE"),
    staffId: z.string().min(1),
    functionId: z.string().min(1),
    locationId: z.string().min(1),
    start: z.string().max(16),
    end: z.string().max(16),
    cancelled: z.boolean(),
  }),
]);
