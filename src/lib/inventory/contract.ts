import { z } from "zod";
import { daySchema } from "../scheduling/calendar";
export const categories = ["FRAMES", "CONTACT_LENSES", "SUPPLIES", "OTHER"] as const;
export const categoryLabels = {
  FRAMES: "Frames",
  CONTACT_LENSES: "Contact lenses",
  SUPPLIES: "Supplies",
  OTHER: "Other",
};
export const itemFields = z.strictObject({
  sku: z
    .string()
    .trim()
    .toUpperCase()
    .regex(
      /^[A-Z0-9][A-Z0-9._/-]{0,59}$/,
      "Use 1–60 letters, numbers, dots, dashes, slashes or underscores for the SKU.",
    ),
  name: z.string().trim().min(2).max(120),
  category: z.enum(categories),
  stockUnit: z.string().trim().min(1).max(40),
  manufacturer: z.string().trim().max(100),
  model: z.string().trim().max(100),
  variant: z.string().trim().max(160),
  notes: z.string().trim().max(1000),
  active: z.boolean(),
});
export function parseQuantity(s: string) {
  if (!/^(0|[1-9]\d{0,9})$/.test(s) || Number(s) > 1000000000)
    throw new Error(
      "Enter a whole stock-unit count from 0 to 1,000,000,000. Fractions and unit conversions are not supported.",
    );
  return Number(s);
}
const common = { operationKey: z.uuid(), reason: z.string().trim().min(3).max(500) };
export const inventoryInput = z.discriminatedUnion("kind", [
  z.strictObject({
    ...common,
    kind: z.literal("ITEM"),
    id: z.string().optional(),
    version: z.number().int().min(0),
    item: itemFields,
  }),
  z.strictObject({
    ...common,
    kind: z.literal("LOCATION"),
    itemId: z.string().min(1),
    itemVersion: z.number().int().min(1),
    locationId: z.string().min(1),
  }),
  z.strictObject({
    ...common,
    kind: z.literal("OPENING"),
    itemId: z.string().min(1),
    itemVersion: z.number().int().min(1),
    stockId: z.string().min(1),
    stockVersion: z.number().int().min(1),
    quantity: z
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
    effectiveOn: daySchema,
    reviewed: z.literal(true),
  }),
]);
const page = z.coerce.number().int().min(1).max(100000).catch(1);
export const inventoryFilters = z.object({
  q: z.string().trim().max(100).catch(""),
  category: z.enum([...categories, ""]).catch(""),
  location: z.string().max(200).catch(""),
  inactive: z.enum(["yes", ""]).catch(""),
  page,
  stockPage: page,
  movementPage: page,
  historyPage: page,
});
