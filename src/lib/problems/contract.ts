import { z } from "zod";
export const problemStatuses = ["ACTIVE", "INACTIVE", "RESOLVED", "ENTERED_IN_ERROR"] as const;
export const problemEyes = ["OD", "OS", "OU", "NA", "UNKNOWN"] as const;
export const problemFields = z
  .strictObject({
    label: z.string().trim().min(2).max(200),
    code: z.string().trim().max(40),
    eye: z.enum(problemEyes),
    status: z.enum(problemStatuses),
    verification: z.enum(["CONFIRMED", "SUSPECTED"]),
    onsetOn: z.union([z.literal(""), z.iso.date()]),
    resolvedOn: z.union([z.literal(""), z.iso.date()]),
    notes: z.string().trim().max(2000),
  })
  .superRefine((d, c) => {
    if (d.status !== "RESOLVED" && d.resolvedOn)
      c.addIssue({ code: "custom", message: "A resolution date requires resolved status." });
    if (d.onsetOn && d.resolvedOn && d.resolvedOn < d.onsetOn)
      c.addIssue({ code: "custom", message: "Resolution cannot precede onset." });
  });
const common = {
  operationKey: z.uuid(),
  patientId: z.string().min(1).max(200),
  reason: z.string().trim().min(3).max(1000),
  reviewed: z.literal(true),
};
export const problemInput = z.strictObject({
  ...common,
  problemId: z.string().max(200),
  version: z.number().int().nonnegative(),
  fields: problemFields,
  sourceEncounterId: z.string().max(200),
  sourceField: z.enum(["MANUAL", "DIAGNOSIS", "ASSESSMENT"]),
  sourceFingerprint: z.string().max(64),
  reviewEncounterId: z.string().max(200),
});
export const problemReviewInput = z.strictObject({
  ...common,
  basisFingerprint: z.string().length(64),
  state: z.enum(["REVIEWED", "NO_ACTIVE_PROBLEMS"]),
});
export type ProblemFields = z.infer<typeof problemFields>;
export const eyeLabels = {
  OD: "Right eye",
  OS: "Left eye",
  OU: "Both eyes",
  NA: "Not applicable",
  UNKNOWN: "Laterality unknown",
};
