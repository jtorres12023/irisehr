import { z } from "zod";
import { daySchema } from "../scheduling/calendar";
import { parseQuantity } from "./contract";
const quantity = z
    .string()
    .trim()
    .refine((s) => {
      try {
        parseQuantity(s);
        return true;
      } catch {
        return false;
      }
    }, "Enter a whole stock-unit count from 0 to 1,000,000,000."),
  positive = quantity.refine((s) => parseQuantity(s) > 0, "Quantity must be positive."),
  reference = z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^$|^[A-Z0-9][A-Z0-9._/-]{0,59}$/),
  common = {
    operationKey: z.uuid(),
    itemId: z.string().min(1),
    stockId: z.string().min(1),
    date: daySchema,
    sourceFingerprint: z.string().length(64),
    reviewed: z.literal(true),
    reason: z.string().trim().min(3).max(500),
    reference,
    lotId: z.string().default(""),
  };
export const stockOperationInput = z.discriminatedUnion("kind", [
  z.strictObject({ ...common, kind: z.literal("COUNT"), observed: quantity }),
  z.strictObject({
    ...common,
    kind: z.literal("ADJUST"),
    direction: z.enum(["ADD", "REMOVE"]),
    quantity: positive,
    relatedMovementId: z.string(),
  }),
  z.strictObject({ ...common, kind: z.literal("DAMAGE"), quantity: positive }),
  z.strictObject({
    ...common,
    kind: z.literal("TRANSFER"),
    destinationId: z.string().min(1),
    quantity: positive,
  }),
  z.strictObject({
    ...common,
    kind: z.literal("RETURN"),
    receiptLineId: z.string().min(1),
    quantity: positive,
    reference: reference.refine((s) => s.length > 0, "Return reference is required."),
  }),
  z.strictObject({ ...common, kind: z.literal("REVERSAL"), originalId: z.string().min(1) }),
]);
