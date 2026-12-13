import { z } from "zod";

export const MAX_IMPORT_BYTES = 100 * 1024;
export const stageLabels = {
  OBJECTIVE: "Objective / autorefraction",
  SUBJECTIVE: "Subjective refraction",
  LENSOMETRY: "Existing glasses / lensometry",
} as const;
const decimal = z
  .string()
  .regex(/^[+-]?\d{1,3}(?:\.\d{1,3})?$/, "Use a decimal string with up to three decimal places.");
const positive = decimal.refine((v) => Number(v) > 0, "Value must be positive.");
const prism = (bases: readonly [string, ...string[]]) =>
  z.strictObject({ value: positive, base: z.enum(bases) });
const kMeridian = z.strictObject({
  powerD: positive.refine((v) => Number(v) <= 100, "Check keratometry power in diopters."),
  axisDeg: z.number().int().min(0).max(180).optional(),
});
export const keratometrySchema = z
  .strictObject({ flat: kMeridian, steep: kMeridian })
  .refine(
    (k) => Number(k.flat.powerD) <= Number(k.steep.powerD),
    "Flat K must not exceed steep K.",
  );
export const eyeSchema = z
  .strictObject({
    keratometry: keratometrySchema.optional(),
    sphere: decimal.refine(
      (v) => Math.abs(Number(v)) <= 40,
      "Sphere must be between -40 and +40 D.",
    ),
    cylinder: decimal
      .refine((v) => Math.abs(Number(v)) <= 20, "Cylinder must be between -20 and +20 D.")
      .optional(),
    axis: z.number().int().min(0).max(180).optional(),
    add: decimal
      .refine((v) => Number(v) >= 0 && Number(v) <= 15, "Add must be between 0 and 15 D.")
      .optional(),
    visualAcuity: z
      .strictObject({
        notation: z.enum(["SNELLEN_FT", "SNELLEN_M", "DECIMAL", "LOGMAR", "TEXT"]),
        value: z.string().trim().min(1).max(50),
      })
      .optional(),
    prismHorizontal: prism(["IN", "OUT"]).optional(),
    prismVertical: prism(["UP", "DOWN"]).optional(),
  })
  .superRefine((eye, ctx) => {
    if (eye.cylinder && Number(eye.cylinder) !== 0 && eye.axis === undefined)
      ctx.addIssue({ code: "custom", message: "Nonzero cylinder requires an axis." });
  });

export const refractionSchema = z
  .strictObject({
    stage: z.enum(["OBJECTIVE", "SUBJECTIVE", "LENSOMETRY"]),
    cylinderConvention: z.enum(["MINUS", "PLUS"]),
    measuredAt: z.iso.datetime({ offset: true }).nullable(),
    sourceLocalTime: z.string().trim().max(80).optional(),
    sourceTimeZone: z
      .string()
      .trim()
      .max(80)
      .refine((v) => {
        try {
          new Intl.DateTimeFormat("en", { timeZone: v });
          return true;
        } catch {
          return false;
        }
      }, "Unknown IANA timezone.")
      .optional(),
    eyes: z
      .strictObject({ OD: eyeSchema.optional(), OS: eyeSchema.optional() })
      .refine((eyes) => !!eyes.OD || !!eyes.OS, "At least one eye is required."),
    distancePdMm: positive.refine((v) => Number(v) <= 100, "Check distance PD.").optional(),
    nearPdMm: positive.refine((v) => Number(v) <= 100, "Check near PD.").optional(),
    notes: z.string().max(3000).optional(),
  })
  .superRefine((record, ctx) => {
    for (const eye of ["OD", "OS"] as const) {
      const cylinder = record.eyes[eye]?.cylinder;
      if (
        cylinder &&
        ((record.cylinderConvention === "MINUS" && Number(cylinder) > 0) ||
          (record.cylinderConvention === "PLUS" && Number(cylinder) < 0))
      )
        ctx.addIssue({
          code: "custom",
          message: `${eye}: cylinder sign conflicts with the declared convention. No automatic transposition is performed.`,
        });
    }
  });
export const instrumentEnvelopeSchema = z
  .strictObject({
    schemaVersion: z.union([z.literal(1), z.literal(2)]),
    messageId: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(/^[a-zA-Z0-9._:-]+$/, "Message ID contains unsupported characters."),
    patient: z
      .strictObject({
        sourceId: z.string().trim().min(1).max(120).optional(),
        name: z.string().trim().max(200).optional(),
        dateOfBirth: z.iso.date().optional(),
      })
      .optional(),
    encounterReference: z.string().trim().max(120).optional(),
    refraction: refractionSchema,
  })
  .superRefine((envelope, ctx) => {
    if (
      envelope.schemaVersion === 1 &&
      Object.values(envelope.refraction.eyes).some((e) => e.keratometry)
    )
      ctx.addIssue({
        code: "custom",
        message:
          "Keratometry requires schemaVersion 2; powers are in diopters and axes in degrees.",
      });
  });
export type Refraction = z.infer<typeof refractionSchema>;
export type InstrumentEnvelope = z.infer<typeof instrumentEnvelopeSchema>;
export type SourceSnapshot = {
  kind: "DEVICE" | "MANUAL";
  name: string;
  manufacturer?: string;
  model?: string;
  connectionId?: string;
  adapter?: string;
  messageId?: string;
  receivedAt?: string;
};
export type RefractionView = {
  id: string;
  importId?: string | null;
  measurements: Refraction;
  source: SourceSnapshot;
  measuredAt: string | null;
  recordedAt: string;
  reviewerName: string;
  reviewNote: string;
};
export function refractionViews(
  records: {
    id: string;
    importId?: string | null;
    measurements: unknown;
    source: unknown;
    measuredAt: Date | null;
    recordedAt: Date;
    reviewerName: string;
    reviewNote: string;
  }[],
): RefractionView[] {
  return records.map((r) => ({
    id: r.id,
    importId: r.importId ?? null,
    measurements: r.measurements as Refraction,
    source: r.source as SourceSnapshot,
    measuredAt: r.measuredAt?.toISOString() ?? null,
    recordedAt: r.recordedAt.toISOString(),
    reviewerName: r.reviewerName,
    reviewNote: r.reviewNote,
  }));
}

export function importWarnings(envelope: InstrumentEnvelope) {
  const warnings = ["Patient and encounter must be confirmed by the reviewing optometrist."];
  if (!envelope.refraction.measuredAt)
    warnings.push(
      "Measurement time is unknown or ambiguous. Receipt time will not be substituted.",
    );
  if (!envelope.patient?.sourceId) warnings.push("No source patient identifier was supplied.");
  return warnings;
}

export function summarizeRefraction(r: Refraction) {
  return (
    (["OD", "OS"] as const)
      .filter((eye) => r.eyes[eye])
      .map((eye) => {
        const e = r.eyes[eye]!;
        return `${eye}: sphere ${e.sphere} D; cylinder ${e.cylinder ?? "not supplied"} D; axis ${e.axis ?? "not supplied"}; add ${e.add ?? "not supplied"} D${e.keratometry ? `; K flat ${e.keratometry.flat.powerD} D @ ${e.keratometry.flat.axisDeg ?? "unknown"}°; K steep ${e.keratometry.steep.powerD} D @ ${e.keratometry.steep.axisDeg ?? "unknown"}°` : ""}${e.visualAcuity ? `; VA ${e.visualAcuity.value} (${e.visualAcuity.notation})` : ""}${e.prismHorizontal ? `; horizontal prism ${e.prismHorizontal.value} prism D ${e.prismHorizontal.base}` : ""}${e.prismVertical ? `; vertical prism ${e.prismVertical.value} prism D ${e.prismVertical.base}` : ""}`;
      })
      .join("\n") +
    `\nCylinder convention: ${r.cylinderConvention}; measured: ${r.measuredAt ?? "unknown"}${r.sourceLocalTime ? `; source local time: ${r.sourceLocalTime}` : ""}${r.sourceTimeZone ? `; source timezone: ${r.sourceTimeZone}` : ""}${r.distancePdMm ? `; distance PD: ${r.distancePdMm} mm` : ""}${r.nearPdMm ? `; near PD: ${r.nearPdMm} mm` : ""}${r.notes ? `\n${r.notes}` : ""}`
  );
}
