import { parse } from "csv-parse/sync";
import { instrumentEnvelopeSchema, type InstrumentEnvelope } from "./contract";

export type ImportFormat = "JSON" | "CSV";
export interface InstrumentAdapter {
  id: string;
  format: ImportFormat;
  parse(raw: string): InstrumentEnvelope;
}
export const csvColumns = [
  "schemaVersion",
  "messageId",
  "stage",
  "cylinderConvention",
  "measuredAt",
  "sourcePatientId",
  "sourcePatientName",
  "sourceBirthDate",
  "sourceLocalTime",
  "sourceTimeZone",
  "encounterReference",
  "eye",
  "sphere",
  "cylinder",
  "axis",
  "add",
  "kFlatD",
  "kFlatAxis",
  "kSteepD",
  "kSteepAxis",
  "vaNotation",
  "vaValue",
  "prismHorizontal",
  "prismHorizontalBase",
  "prismVertical",
  "prismVerticalBase",
  "distancePdMm",
  "nearPdMm",
  "notes",
];
const commonColumns = csvColumns.filter(
  (c) =>
    ![
      "eye",
      "sphere",
      "cylinder",
      "axis",
      "add",
      "kFlatD",
      "kFlatAxis",
      "kSteepD",
      "kSteepAxis",
      "vaNotation",
      "vaValue",
      "prismHorizontal",
      "prismHorizontalBase",
      "prismVertical",
      "prismVerticalBase",
    ].includes(c),
);
const optional = (v?: string) => (v === undefined || v === "" ? undefined : v);

const csvAdapter: InstrumentAdapter = {
  id: "iris-refraction-csv@2",
  format: "CSV",
  parse(raw) {
    const rows = parse(raw, {
      columns(headers: string[]) {
        if (
          new Set(headers).size !== headers.length ||
          headers.some((h) => !csvColumns.includes(h))
        )
          throw new Error("CSV has duplicate or unsupported column names.");
        for (const required of ["messageId", "stage", "cylinderConvention", "eye", "sphere"])
          if (!headers.includes(required)) throw new Error(`CSV requires the ${required} column.`);
        return headers;
      },
      bom: true,
      trim: true,
      skip_empty_lines: true,
      max_record_size: 100 * 1024,
    }) as Record<string, string>[];
    if (rows.length < 1 || rows.length > 2)
      throw new Error("A CSV batch must have one or two rows, one per eye.");
    const first = rows[0];
    if (rows.some((r) => commonColumns.some((c) => (r[c] || "") !== (first[c] || ""))))
      throw new Error(
        "All rows must describe the same message, patient, time, and refraction stage.",
      );
    const eyes: Record<string, unknown> = {};
    for (const row of rows) {
      if (!["OD", "OS"].includes(row.eye) || eyes[row.eye])
        throw new Error(
          "Use OD or OS once per batch; duplicate or unknown laterality is not accepted.",
        );
      eyes[row.eye] = {
        sphere: row.sphere,
        keratometry:
          row.kFlatD || row.kSteepD || row.kFlatAxis || row.kSteepAxis
            ? {
                flat: {
                  powerD: row.kFlatD,
                  axisDeg:
                    optional(row.kFlatAxis) === undefined ? undefined : Number(row.kFlatAxis),
                },
                steep: {
                  powerD: row.kSteepD,
                  axisDeg:
                    optional(row.kSteepAxis) === undefined ? undefined : Number(row.kSteepAxis),
                },
              }
            : undefined,
        cylinder: optional(row.cylinder),
        axis: optional(row.axis) === undefined ? undefined : Number(row.axis),
        add: optional(row.add),
        visualAcuity:
          row.vaValue || row.vaNotation
            ? { notation: row.vaNotation, value: row.vaValue }
            : undefined,
        prismHorizontal:
          row.prismHorizontal || row.prismHorizontalBase
            ? { value: row.prismHorizontal, base: row.prismHorizontalBase }
            : undefined,
        prismVertical:
          row.prismVertical || row.prismVerticalBase
            ? { value: row.prismVertical, base: row.prismVerticalBase }
            : undefined,
      };
    }
    return instrumentEnvelopeSchema.parse({
      schemaVersion: Number(first.schemaVersion || "1"),
      messageId: first.messageId,
      patient: {
        sourceId: optional(first.sourcePatientId),
        name: optional(first.sourcePatientName),
        dateOfBirth: optional(first.sourceBirthDate),
      },
      encounterReference: optional(first.encounterReference),
      refraction: {
        stage: first.stage,
        cylinderConvention: first.cylinderConvention,
        measuredAt: first.measuredAt || null,
        sourceLocalTime: optional(first.sourceLocalTime),
        sourceTimeZone: optional(first.sourceTimeZone),
        eyes,
        distancePdMm: optional(first.distancePdMm),
        nearPdMm: optional(first.nearPdMm),
        notes: optional(first.notes),
      },
    });
  },
};

const jsonAdapter: InstrumentAdapter = {
  id: "iris-refraction-json@2",
  format: "JSON",
  parse(raw) {
    return instrumentEnvelopeSchema.parse(JSON.parse(raw.replace(/^\uFEFF/, "")));
  },
};
export const adapters: Record<ImportFormat, InstrumentAdapter> = {
  JSON: jsonAdapter,
  CSV: csvAdapter,
};

export function stableJson(input: unknown): string {
  if (Array.isArray(input)) return `[${input.map(stableJson).join(",")}]`;
  if (input !== null && typeof input === "object")
    return `{${Object.entries(input)
      .filter(([, value]) => value !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, value]) => `${JSON.stringify(key)}:${stableJson(value)}`)
      .join(",")}}`;
  return JSON.stringify(input);
}

export function simulatedResult(
  messageId: string,
  sourcePatientId = "MV-1001",
): InstrumentEnvelope {
  return {
    schemaVersion: 1,
    messageId,
    patient: { sourceId: sourcePatientId, name: "Synthetic patient — confirm identity" },
    refraction: {
      stage: "SUBJECTIVE",
      cylinderConvention: "MINUS",
      measuredAt: new Date().toISOString(),
      eyes: {
        OD: {
          sphere: "-1.125",
          cylinder: "-0.50",
          axis: 180,
          visualAcuity: { notation: "SNELLEN_FT", value: "20/20" },
        },
        OS: {
          sphere: "-1.50",
          cylinder: "-0.25",
          axis: 175,
          visualAcuity: { notation: "SNELLEN_FT", value: "20/20" },
        },
      },
      notes: "Simulated measurements for integration testing only.",
    },
  };
}

export function simulatedObjectiveResult(
  messageId: string,
  sourcePatientId = "MV-1001",
): InstrumentEnvelope {
  const result = simulatedResult(messageId, sourcePatientId);
  result.schemaVersion = 2;
  result.refraction.stage = "OBJECTIVE";
  for (const eye of ["OD", "OS"] as const)
    result.refraction.eyes[eye]!.keratometry = {
      flat: { powerD: "43.125", axisDeg: 180 },
      steep: { powerD: "44.00", axisDeg: 90 },
    };
  return result;
}
