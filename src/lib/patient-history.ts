import { z } from "zod";

export const historyLabels = {
  allergies: "Allergies",
  medications: "Medications",
  medicalHistory: "Medical history",
  ocularHistory: "Ocular history",
  familyHistory: "Family history",
  eyeEvents: "Eye surgeries & injuries",
} as const;
export const historyKeys = Object.keys(historyLabels) as HistoryKey[];
export type HistoryKey = keyof typeof historyLabels;
export const historyKeySchema = z.enum([
  "allergies",
  "medications",
  "medicalHistory",
  "ocularHistory",
  "familyHistory",
  "eyeEvents",
]);
export const historyStatusLabels = {
  NOT_REVIEWED: "Not reviewed",
  UNKNOWN: "Patient unsure",
  NONE: "None reported",
  PRESENT: "History reported",
};
const status = z.enum(["NOT_REVIEWED", "UNKNOWN", "NONE", "PRESENT"]);
const text = z.string().trim().max(10000);
const allergy = z
  .object({
    substance: z.string().trim().min(1).max(200),
    reaction: z.string().trim().min(1).max(500),
    severity: z.enum(["UNSPECIFIED", "MILD", "MODERATE", "SEVERE"]),
  })
  .strict();
const family = z
  .object({
    condition: z.string().trim().min(1).max(300),
    relative: z.string().trim().min(1).max(200),
    notes: z.string().trim().max(1000),
  })
  .strict();
const eyeEvent = z
  .object({
    kind: z.enum(["SURGERY", "INJURY"]),
    description: z.string().trim().min(1).max(500),
    eye: z.enum(["OD", "OS", "OU", "UNKNOWN"]),
    date: z
      .union([z.literal(""), z.iso.date()])
      .refine(
        (s) => !s || s <= new Date().toISOString().slice(0, 10),
        "Historical event dates cannot be in the future.",
      ),
    provider: z.string().trim().max(300),
    notes: z.string().trim().max(1000),
  })
  .strict();
function structured<T extends z.ZodType>(entry: T) {
  return z
    .object({ status, notes: text, entries: z.array(entry).max(100) })
    .strict()
    .superRefine((data, ctx) => {
      if (data.status === "PRESENT" && !data.entries.length)
        ctx.addIssue({ code: "custom", message: "Add at least one entry for reported history." });
      if (data.status !== "PRESENT" && data.entries.length)
        ctx.addIssue({
          code: "custom",
          message: "Resolve the listed entries before selecting a different history status.",
        });
    });
}
export const historySchemas = {
  allergies: structured(allergy).superRefine((data, ctx) => {
    if (data.status === "NONE" && data.notes)
      ctx.addIssue({
        code: "custom",
        message:
          "Reconcile and clear the existing allergy note before recording no known allergies.",
      });
  }),
  medications: z.object({ text }).strict(),
  medicalHistory: z.object({ text }).strict(),
  ocularHistory: z.object({ text }).strict(),
  familyHistory: structured(family),
  eyeEvents: structured(eyeEvent),
};
export const historySectionsSchema = z.object(historySchemas);
export type HistorySections = z.infer<typeof historySectionsSchema>;
export type HistoryReview = { reviewerId: string; reviewerName: string; reviewedAt: string };
export type PatientHistory = {
  sections: HistorySections;
  reviews: Partial<Record<HistoryKey, HistoryReview>>;
};
type LegacyHistory = {
  allergies: string;
  medications: string;
  medicalHistory: string;
  ocularHistory: string;
  history?: unknown;
};
export function readPatientHistory(patient: LegacyHistory): PatientHistory {
  const stored = patient.history as Partial<PatientHistory> | undefined;
  const parsed = historySectionsSchema.safeParse(stored?.sections);
  if (parsed.success) return { sections: parsed.data, reviews: stored?.reviews || {} };
  return {
    sections: {
      allergies: { status: "NOT_REVIEWED", notes: patient.allergies, entries: [] },
      medications: { text: patient.medications },
      medicalHistory: { text: patient.medicalHistory },
      ocularHistory: { text: patient.ocularHistory },
      familyHistory: { status: "NOT_REVIEWED", notes: "", entries: [] },
      eyeEvents: { status: "NOT_REVIEWED", notes: "", entries: [] },
    },
    reviews: {},
  };
}
export function summarizeHistory(key: HistoryKey, data: HistorySections[HistoryKey]): string {
  if ("text" in data) return data.text || "Not documented";
  const intro =
    key === "allergies"
      ? {
          ...historyStatusLabels,
          NONE: "No known allergies",
          PRESENT: "Reported allergies",
          NOT_REVIEWED: "Not yet reconciled",
        }[data.status]
      : historyStatusLabels[data.status];
  const entries = data.entries.map((entry) => {
    if ("substance" in entry)
      return `${entry.substance} — ${entry.reaction} · Severity: ${entry.severity.toLowerCase()}`;
    if ("condition" in entry)
      return `${entry.condition} · ${entry.relative}${entry.notes ? ` · ${entry.notes}` : ""}`;
    return `${entry.kind === "SURGERY" ? "Surgery" : "Injury"}: ${entry.description} · ${{ OD: "Right eye", OS: "Left eye", OU: "Both eyes", UNKNOWN: "Eye unknown" }[entry.eye]} · ${entry.date || "Date unknown"}${entry.provider ? ` · ${entry.provider}` : ""}${entry.notes ? ` · ${entry.notes}` : ""}`;
  });
  return [intro, ...entries, data.notes].filter(Boolean).join("\n");
}
