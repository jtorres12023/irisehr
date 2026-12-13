import { z } from "zod";
import { daySchema } from "../scheduling/calendar";
import { parseQuantity } from "./contract";
import { parseMoney } from "../billing/contract";
const code = z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9._/-]{0,59}$/),
  common = {
    operationKey: z.uuid(),
    reason: z.string().trim().min(3).max(500),
    version: z.number().int().min(0),
  },
  cost = z
    .string()
    .trim()
    .refine((s) => {
      try {
        parseMoney(s);
        return true;
      } catch {
        return false;
      }
    }, "Enter a nonnegative USD unit cost with up to two decimal places."),
  qty = z
    .string()
    .trim()
    .refine((s) => {
      try {
        return parseQuantity(s) > 0;
      } catch {
        return false;
      }
    }, "Enter a positive whole stock-unit quantity.");
export const draftLine = z.strictObject({
  key: z.uuid(),
  stockId: z.string().min(1),
  quantity: qty,
  unitCost: cost,
});
export const purchasingInput = z.discriminatedUnion("kind", [
  z.strictObject({
    ...common,
    kind: z.literal("SUPPLIER"),
    id: z.string().optional(),
    code,
    name: z.string().trim().min(2).max(120),
    contact: z.string().trim().max(100),
    email: z.union([z.email(), z.literal("")]),
    phone: z.string().trim().max(40),
    address: z.string().trim().max(500),
    notes: z.string().trim().max(1000),
    active: z.boolean(),
  }),
  z.strictObject({
    ...common,
    kind: z.literal("ORDER"),
    id: z.string().optional(),
    reference: code,
    supplierId: z.string().min(1),
    locationId: z.string().min(1),
    lines: z.array(draftLine).min(1).max(50),
  }),
  z.strictObject({
    ...common,
    kind: z.literal("ORDER_STATE"),
    orderId: z.string().min(1),
    action: z.enum(["ISSUE", "CANCEL", "CLOSE"]),
    sourceFingerprint: z.string().length(64),
    reviewed: z.literal(true),
    remainderAcknowledged: z.boolean(),
  }),
  z.strictObject({
    ...common,
    kind: z.literal("RECEIVE"),
    orderId: z.string().min(1),
    reference: code,
    receivedOn: daySchema,
    sourceFingerprint: z.string().length(64),
    reviewed: z.literal(true),
    costChangesAcknowledged: z.boolean(),
    lines: z
      .array(z.strictObject({ orderLineId: z.string().min(1), quantity: qty, unitCost: cost }))
      .min(1)
      .max(50),
  }),
]);
