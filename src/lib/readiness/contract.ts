import { z } from "zod";
export const checklistLabels = {
  identity: "Patient and encounter identity checked",
  history: "History, allergies and medications reviewed",
  measurements: "Pretest measurements saved and reviewed",
  instruments: "Instrument results reviewed or not needed",
} as const;
export type ChecklistKey = keyof typeof checklistLabels;
const item = z
  .strictObject({
    status: z.enum(["PENDING", "DONE", "DEFERRED", "NOT_NEEDED"]),
    note: z.string().trim().max(1000),
  })
  .refine(
    (v) => !["DEFERRED", "NOT_NEEDED"].includes(v.status) || v.note.length >= 3,
    "Explain deferred or not-needed preparation.",
  );
export const checklistSchema = z.strictObject({
  identity: item,
  history: item,
  measurements: item,
  instruments: item,
});
export type Checklist = z.infer<typeof checklistSchema>;
export const blankChecklist = (): Checklist =>
  Object.fromEntries(
    Object.keys(checklistLabels).map((key) => [key, { status: "PENDING", note: "" }]),
  ) as Checklist;
const base = {
  encounterId: z.string().min(1).max(200),
  version: z.number().int().nonnegative(),
  operationKey: z.uuid(),
  sourceFingerprint: z.string().length(64),
  reason: z.string().trim().min(3).max(1000),
  reviewed: z.boolean(),
  unresolvedAcknowledged: z.boolean(),
};
export const readinessInput = z.discriminatedUnion("operation", [
  z.strictObject({ ...base, operation: z.literal("SAVE"), items: checklistSchema }),
  z.strictObject({ ...base, operation: z.literal("SEND"), items: checklistSchema }),
  z.strictObject({ ...base, operation: z.enum(["ACCEPT", "WITHDRAW", "RETURN"]) }),
]);
export function outstanding(items: Checklist) {
  return Object.entries(items)
    .filter(([, v]) => ["PENDING", "DEFERRED"].includes(v.status))
    .map(([key]) => key as ChecklistKey);
}
