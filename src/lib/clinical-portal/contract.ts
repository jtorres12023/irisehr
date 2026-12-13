import { z } from "zod";
const text = (n: number) => z.string().trim().max(n),
  id = text(200).min(1),
  review = { operationKey: z.uuid(), reason: text(2000).min(3), reviewed: z.literal(true) };
export const publicationInput = z.strictObject({
  ...review,
  patientId: id,
  kind: z.enum(["VISIT_SUMMARY", "PRESCRIPTION"]),
  sourceId: id,
  basisFingerprint: z.string().length(64),
  title: text(160).min(3),
  summary: text(10000),
  plan: text(10000),
  followUp: text(5000),
});
export const withdrawalInput = z.strictObject({
  ...review,
  patientId: id,
  publicationId: id,
  basisFingerprint: z.string().length(64),
});
export const formInput = z.strictObject({
  ...review,
  formId: text(200),
  version: z.number().int().nonnegative(),
  code: text(40).regex(/^[A-Z0-9][A-Z0-9._-]*$/),
  title: text(160).min(3),
  purpose: text(1000).min(3),
  body: z
    .string()
    .min(10)
    .max(30000)
    .refine((v) => v.trim().length >= 10, "Write the full consent wording."),
  active: z.boolean(),
});
export const responseInput = z.strictObject({
  operationKey: z.uuid(),
  formVersionId: id,
  previousId: text(200),
  version: z.number().int().nonnegative(),
  basisFingerprint: z.string().length(64),
  decision: z.enum(["ACCEPT", "DECLINE", "WITHDRAW"]),
  selfAttested: z.literal(true),
});
export const consentReviewInput = z.strictObject({
  ...review,
  patientId: id,
  responseId: id,
  version: z.number().int().nonnegative(),
  basisFingerprint: z.string().length(64),
  decision: z.enum(["REVIEWED", "FOLLOW_UP"]),
});
export type ClinicalSnapshot = {
  schemaVersion: 1;
  kind: "VISIT_SUMMARY" | "PRESCRIPTION";
  patient: { firstName: string; lastName: string; dateOfBirth: string; mrn: string };
  practice: { name: string; address: string };
  provider: string;
  visitOn?: string;
  content?: { title: string; summary: string; plan: string; followUp: string };
  prescription?: {
    kind: string;
    parameters: { OD: Record<string, string>; OS: Record<string, string>; notes: string };
    issuedAt: string;
    expiresAt: string;
    medicalReason: string;
  };
};
export const safeForm = (f: {
  id: string;
  formId: string;
  version: number;
  code: string;
  title: string;
  purpose: string;
  body: string;
}) => ({
  id: f.id,
  formId: f.formId,
  version: f.version,
  code: f.code,
  title: f.title,
  purpose: f.purpose,
  body: f.body,
});
