import { z } from "zod";
export const appointmentChange = z.discriminatedUnion("operation", [
  z.strictObject({
    operation: z.literal("RESCHEDULE"),
    appointmentId: z.string().min(1).max(200),
    version: z.number().int().positive(),
    operationKey: z.uuid(),
    reason: z.string().trim().min(3).max(1000),
    reviewed: z.literal(true),
    providerId: z.string().min(1),
    locationId: z.string().min(1),
    localStartsAt: z.string().max(40),
    duration: z.number().int().min(10).max(180),
    visitReason: z.string().trim().min(1).max(300),
  }),
  z.strictObject({
    operation: z.enum(["NO_SHOW", "RESTORE_NO_SHOW"]),
    appointmentId: z.string().min(1).max(200),
    version: z.number().int().positive(),
    operationKey: z.uuid(),
    reason: z.string().trim().min(3).max(1000),
    reviewed: z.literal(true),
  }),
]);
export const closureLabels = {
  followUp: "Follow-up scheduling addressed",
  documents: "Patient documents / prescription handoff addressed",
  billing: "Billing handoff addressed",
} as const;
const item = z
  .strictObject({
    status: z.enum(["PENDING", "DONE", "NOT_NEEDED"]),
    note: z.string().trim().max(1000),
  })
  .refine(
    (v) => v.status !== "NOT_NEEDED" || v.note.length >= 3,
    "Explain why a checkout item is not needed.",
  );
export const closureItems = z.strictObject({ followUp: item, documents: item, billing: item });
export type ClosureItems = z.infer<typeof closureItems>;
export const blankClosure = (): ClosureItems => ({
  followUp: { status: "PENDING", note: "" },
  documents: { status: "PENDING", note: "" },
  billing: { status: "PENDING", note: "" },
});
export const closureInput = z.strictObject({
  encounterId: z.string().min(1).max(200),
  version: z.number().int().nonnegative(),
  operationKey: z.uuid(),
  operation: z.enum(["SAVE", "CLOSE", "REOPEN"]),
  sourceFingerprint: z.string().length(64),
  reason: z.string().trim().min(3).max(1000),
  items: closureItems,
  reviewed: z.boolean(),
  unresolvedAcknowledged: z.boolean(),
});
