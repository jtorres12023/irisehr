import { z } from "zod";
import { formatInTimeZone } from "date-fns-tz";
import { bilateralFields } from "../clinical";
export const metricKeys = [
  "iop",
  "sphere",
  "cylinder",
  "axis",
  "add",
  "kFlat",
  "kSteep",
  "vaDistance",
  "vaNear",
  "refractionVA",
] as const;
export const metricDefinitions = Object.fromEntries(
  metricKeys.map((key) => {
    const f = bilateralFields.find((f) => f.key === key);
    return [
      key,
      {
        key,
        label: f?.label || "Refraction acuity (as recorded)",
        unit: f?.unit || "Recorded notation",
        plot: !["axis", "vaDistance", "vaNear"].includes(key),
      },
    ];
  }),
) as Record<
  (typeof metricKeys)[number],
  { key: string; label: string; unit: string; plot: boolean }
>;
export const measurementFilters = z
  .strictObject({
    metric: z.enum(metricKeys).default("iop"),
    eye: z.enum(["ALL", "OD", "OS"]).default("ALL"),
    stage: z.enum(["ALL", "EXAM", "OBJECTIVE", "SUBJECTIVE", "LENSOMETRY"]).default("ALL"),
    method: z.string().max(64).default(""),
    includeDrafts: z.boolean().default(false),
    from: z.union([z.literal(""), z.iso.date()]).default(""),
    through: z.union([z.literal(""), z.iso.date()]).default(""),
    timeBasis: z.enum(["MEASURED", "VISIT"]).default("MEASURED"),
  })
  .refine((d) => !d.from || !d.through || d.from <= d.through, "Date range ends before it begins.");
export type MeasurementFilters = z.infer<typeof measurementFilters>;
export type Observation = {
  id: string;
  metric: (typeof metricKeys)[number];
  eye: "OD" | "OS";
  stage: string;
  encounterId: string;
  encounterVersion: number;
  encounterAt: string;
  signedAt: string | null;
  state: "SIGNED" | "DRAFT";
  sourceKind: "EXAM" | "REFRACTION";
  sourceSection: string;
  sourceRecordId: string;
  sourceName: string;
  sourceMessageId: string;
  author: string;
  authorId: string;
  recordedAt: string | null;
  measuredAt: string | null;
  rawValue: string;
  unit: string;
  method: string;
  methodKey: string;
  convention: string;
  availability: string;
  value: number | null;
  comparable: boolean;
  reason: string;
  groupKey: string;
  sourceTimeZone: string;
  sourceLocalTime: string;
};
export function selectObservations(rows: Observation[], input: unknown, timezone: string) {
  const f = measurementFilters.parse(input);
  return rows
    .filter(
      (r) =>
        r.metric === f.metric &&
        (f.eye === "ALL" || r.eye === f.eye) &&
        (f.stage === "ALL" || r.stage === f.stage) &&
        (!f.method || r.methodKey === f.method) &&
        (f.includeDrafts || r.state === "SIGNED"),
    )
    .filter((r) => {
      if (!f.from && !f.through) return true;
      const instant = f.timeBasis === "VISIT" ? r.encounterAt : r.measuredAt;
      if (!instant) return false;
      const day = formatInTimeZone(instant, timezone, "yyyy-MM-dd");
      return (!f.from || day >= f.from) && (!f.through || day <= f.through);
    });
}
export function compareObservations(a: Observation | undefined, b: Observation | undefined) {
  if (!a || !b)
    return { compatible: false, message: "Select two source observations.", difference: null };
  if (a.id === b.id)
    return { compatible: false, message: "Select two different observations.", difference: null };
  if (!a.comparable || !b.comparable)
    return {
      compatible: false,
      message:
        (!a.comparable ? a.reason : b.reason) || "This observation lacks comparison context.",
      difference: null,
    };
  if (a.groupKey !== b.groupKey)
    return {
      compatible: false,
      message:
        "These observations are not comparable. Match eye, stage, units, recorded method, convention and signed/draft state, with known measurement times.",
      difference: null,
    };
  const difference = b.value! - a.value!;
  if (!Number.isFinite(difference))
    return {
      compatible: false,
      message: "Numeric difference exceeds supported precision.",
      difference: null,
    };
  return {
    compatible: true,
    message:
      "Second selected value minus first selected value; no clinical interpretation is generated.",
    difference,
  };
}
