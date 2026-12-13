import { z } from "zod";
import {
  historyKeys,
  historyLabels,
  historySchemas,
  type HistoryKey,
  type HistorySections,
} from "../patient-history";
export const intakeFields = {
  visitReason: "Reason for visit",
  ...historyLabels,
  phone: "Phone",
  email: "Email",
};
export const formSnapshot = (kind: string) => ({
  schemaVersion: 1,
  kind,
  title: kind === "CONTACT" ? "Adult contact correction request" : "Adult previsit questionnaire",
  fields:
    kind === "CONTACT"
      ? { phone: "Proposed phone", email: "Proposed email" }
      : { visitReason: "Reason for visit", ...historyLabels },
  notice:
    "Patient-reported proposal. Staff review required; submission does not change the chart. Adult self access only.",
});
const text = (n: number) => z.string().max(n),
  id = z.string().min(1).max(200),
  common = {
    operationKey: z.uuid(),
    appointmentId: text(200),
    appointmentVersion: z.number().int().nonnegative(),
    supersedesId: text(200),
    selfAttested: z.literal(true),
  };
const report = z
  .strictObject({ answer: z.enum(["UNKNOWN", "NONE", "REPORTED"]), text: text(5000) })
  .refine(
    (v) => v.answer !== "REPORTED" || !!v.text.trim(),
    "Describe the reported history, or choose unsure / none reported.",
  );
export const reportSchema = z.strictObject({
  visitReason: text(3000).refine(
    (v) => v.trim().length >= 3,
    "Describe your reason for the visit.",
  ),
  allergies: report,
  medications: report,
  medicalHistory: report,
  ocularHistory: report,
  familyHistory: report,
  eyeEvents: report,
});
export const contactSchema = z
  .strictObject({
    phone: text(50).optional(),
    email: z.union([z.email(), z.literal("")]).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Select a contact field to propose.");
export const submissionInput = z.discriminatedUnion("kind", [
  z.strictObject({ ...common, kind: z.literal("CONTACT"), data: contactSchema }),
  z.strictObject({ ...common, kind: z.literal("HISTORY"), data: reportSchema }),
]);
export const reviewInput = z.strictObject({
  patientId: id,
  submissionId: id,
  version: z.number().int().nonnegative(),
  basisFingerprint: z.string().length(64),
  field: z.enum(["visitReason", ...historyKeys, "phone", "email"] as [
    "visitReason",
    ...HistoryKey[],
    "phone",
    "email",
  ]),
  decision: z.enum(["ACCEPT", "KEEP", "REJECT", "DEFER"]),
  after: z.unknown(),
  identityVerified: z.boolean(),
  note: z.string().trim().min(3).max(2000),
  operationKey: z.uuid(),
  reviewed: z.literal(true),
});
export const intakeFilters = z.object({
  kind: z.enum(["ALL", "CONTACT", "HISTORY"]).catch("ALL"),
  status: z.enum(["PENDING", "ALL", "COMPLETE", "SUPERSEDED"]).catch("PENDING"),
  q: z.string().trim().max(100).catch(""),
  page: z.coerce.number().int().min(1).max(100000).catch(1),
});
export const reportText = (v: unknown) =>
  typeof v === "string"
    ? v
    : (v as { answer: string; text: string }).answer === "UNKNOWN"
      ? `Patient unsure${(v as { text: string }).text ? `: ${(v as { text: string }).text}` : ""}`
      : (v as { answer: string; text: string }).answer === "NONE"
        ? `Patient reports none${(v as { text: string }).text ? `: ${(v as { text: string }).text}` : ""}`
        : (v as { text: string }).text;
export function suggestedHistory(
  field: HistoryKey,
  current: HistorySections[HistoryKey],
  report: unknown,
): HistorySections[HistoryKey] {
  const note = reportText(report);
  if ("text" in current)
    return { text: [current.text, `Patient intake report: ${note}`].filter(Boolean).join("\n") };
  return {
    ...current,
    notes: [current.notes, `Patient intake report: ${note}`].filter(Boolean).join("\n"),
  };
}
export function validatedAfter(field: string, value: unknown) {
  if (field === "phone") return text(50).parse(value);
  if (field === "email") return z.union([z.email(), z.literal("")]).parse(value);
  if (!Object.hasOwn(historySchemas, field))
    throw new Error(
      "Visit reason is reviewed here without automatically editing an exam. Use Keep / reviewed or the exam workflow.",
    );
  return historySchemas[field as HistoryKey].parse(value);
}
