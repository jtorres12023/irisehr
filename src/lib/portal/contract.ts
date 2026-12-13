import { z } from "zod";
export const operationKey = z.uuid();
export const messageSchema = z
  .string()
  .trim()
  .min(3)
  .max(2000)
  .refine(
    (v) => !/(?:\d[ -]?){13,19}/.test(v),
    "Do not include card or bank account numbers in a message.",
  );
export const callbackSchema = z.strictObject({
  schemaVersion: z.literal(1),
  environment: z.literal("SANDBOX"),
  practiceId: z.string().min(1).max(200),
  intentId: z.uuid(),
  eventId: z.string().min(1).max(200),
  amountMinor: z.number().int().positive().max(1000000000),
  currency: z.literal("USD"),
  outcome: z.enum(["SUCCEEDED", "DECLINED"]),
  reference: z.string().min(1).max(200),
});
export type PaymentCallback = z.infer<typeof callbackSchema>;
export type PaymentPlan = { invoiceId: string; amountMinor: number }[];
