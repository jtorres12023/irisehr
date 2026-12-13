import { z } from "zod";
const day = z.union([z.literal(""), z.iso.date()]);
export const medicationFields = z
  .strictObject({
    name: z.string().trim().min(2).max(200),
    strength: z.string().trim().max(100),
    dose: z.string().trim().max(100),
    route: z.string().trim().max(100),
    frequency: z.string().trim().max(200),
    eye: z.enum(["OD", "OS", "OU", "NA", "UNKNOWN"]),
    status: z.enum(["ACTIVE", "ON_HOLD", "STOPPED", "ENTERED_IN_ERROR"]),
    verification: z.enum(["REPORTED", "VERIFIED"]),
    reportedBy: z.enum(["PATIENT", "CAREGIVER", "CLINICIAN", "EXTERNAL_RECORD"]),
    startedOn: day,
    stoppedOn: day,
    notes: z.string().trim().max(2000),
  })
  .superRefine((d, c) => {
    if (d.stoppedOn && d.status !== "STOPPED")
      c.addIssue({ code: "custom", message: "A stop date requires stopped status." });
    if (d.startedOn && d.stoppedOn && d.stoppedOn < d.startedOn)
      c.addIssue({ code: "custom", message: "Stop date cannot precede start date." });
  });
export const careFields = z.strictObject({
  title: z.string().trim().min(3).max(160),
  description: z.string().trim().min(3).max(4000),
  status: z.enum(["ACTIVE", "COMPLETED", "CANCELLED", "ENTERED_IN_ERROR"]),
  followUpOn: day,
  relatedProblemId: z.string().max(200),
});
const base = {
  operationKey: z.uuid(),
  patientId: z.string().min(1).max(200),
  recordId: z.string().max(200),
  version: z.number().int().nonnegative(),
  sourceEncounterId: z.string().max(200),
  sourceField: z.enum(["MANUAL", "MEDICATIONS", "PLAN"]),
  sourceFingerprint: z.string().max(64),
  reason: z.string().trim().min(3).max(1000),
  reviewed: z.literal(true),
};
export const longitudinalInput = z.discriminatedUnion("kind", [
  z.strictObject({ ...base, kind: z.literal("MEDICATION"), fields: medicationFields }),
  z.strictObject({
    ...base,
    kind: z.literal("CARE_PLAN"),
    fields: careFields,
    taskMode: z.enum(["NONE", "CREATE", "SYNC", "KEEP"]),
    taskVersion: z.number().int().nonnegative(),
    assigneeId: z.string().max(200),
    taskStatus: z.enum(["OPEN", "IN_PROGRESS", "COMPLETED", "CANCELLED"]),
    priority: z.enum(["ROUTINE", "HIGH", "URGENT"]),
  }),
]);
export const reconciliationInput = z.strictObject({
  operationKey: z.uuid(),
  patientId: z.string().min(1).max(200),
  basisFingerprint: z.string().length(64),
  state: z.enum(["RECONCILED", "NO_CURRENT_MEDICATIONS", "UNABLE_TO_CONFIRM"]),
  reason: z.string().trim().min(3).max(1000),
  reviewed: z.literal(true),
  legacyAcknowledged: z.literal(true),
});
export type MedicationFields = z.infer<typeof medicationFields>;
export type CareFields = z.infer<typeof careFields>;

export const clinicalFieldLabels: Record<string, string> = {
  name: "Medication",
  strength: "Strength",
  dose: "Dose as recorded",
  route: "Route",
  frequency: "Frequency",
  eye: "Laterality",
  status: "Status",
  verification: "Verification",
  reportedBy: "Reported by",
  startedOn: "Started",
  stoppedOn: "Stopped",
  notes: "Notes",
  title: "Plan",
  description: "Plan details",
  followUpOn: "Follow-up date",
  relatedProblemId: "Related problem",
};
