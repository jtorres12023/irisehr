import { z } from "zod";
import type { Findings } from "./clinical";
import type { Refraction } from "./instruments/contract";

export const startingPointEventSchema = z.strictObject({
  id: z.uuid(),
  kind: z.enum(["APPLY", "UNDO"]),
  refractionId: z.string().min(1).max(200),
  keys: z.array(z.string()).min(1).max(11),
  before: z.record(z.string(), z.string().max(10000)),
  undoOf: z.uuid().optional(),
});
export type StartingPointEvent = z.infer<typeof startingPointEventSchema>;
export type StartingPointHistory = {
  id: string;
  operationId: string;
  kind: "APPLY" | "UNDO";
  refractionId: string;
  before: Findings;
  after: Findings;
  sourceName: string;
  actorName: string;
  at: string;
  undoOf?: string;
};
/** Copy only supplied values, preserving device precision. Add and VA remain clinician-entered. */
export function startingPointValues(source: Refraction): Findings {
  if (source.stage !== "OBJECTIVE") throw new Error("Choose a reviewed objective measurement.");
  const result: Findings = { cylinderConvention: source.cylinderConvention };
  for (const eye of ["OD", "OS"] as const) {
    const value = source.eyes[eye];
    if (!value) continue;
    result[`sphere${eye}`] = value.sphere;
    if (value.cylinder !== undefined) result[`cylinder${eye}`] = value.cylinder;
    if (value.axis !== undefined) result[`axis${eye}`] = String(value.axis);
    if (value.keratometry) {
      result[`kFlat${eye}`] = value.keratometry.flat.powerD;
      result[`kSteep${eye}`] = value.keratometry.steep.powerD;
    }
  }
  return result;
}
export function selectedStartingPoint(source: Refraction, keys: string[]): Findings {
  const supplied = startingPointValues(source);
  if (new Set(keys).size !== keys.length || keys.some((key) => !(key in supplied)))
    throw new Error("Select only values supplied by the reviewed measurement.");
  if (keys.some((k) => /^(sphere|cylinder|axis)/.test(k)) && !keys.includes("cylinderConvention"))
    throw new Error("Review the cylinder convention before copying refraction.");
  if (keys.length === 1 && keys[0] === "cylinderConvention")
    throw new Error("Select a measurement to copy.");
  return Object.fromEntries(keys.map((key) => [key, supplied[key]]));
}
export function canUndoStartingPoint(
  findings: Findings,
  original: Pick<StartingPointHistory, "after">,
) {
  return Object.entries(original.after).every(([key, value]) => (findings[key] ?? "") === value);
}
export const examSourceSchema = z.strictObject({
  encounterId: z.string().min(1).max(200),
  version: z.number().int().positive(),
  eyes: z
    .array(z.enum(["OD", "OS"]))
    .min(1)
    .max(2)
    .refine((e) => new Set(e).size === e.length),
  includeAdd: z.boolean(),
  reviewed: z.literal(true),
});
export type ExamSource = z.infer<typeof examSourceSchema>;
export type PrescriptionExamSource = {
  encounterId: string;
  patientId: string;
  version: number;
  status: string;
  findings: Findings;
  savedAt: string;
};
export function examPrescriptionValues(
  findings: Findings,
  eyes: ("OD" | "OS")[],
  includeAdd: boolean,
) {
  if (!["MINUS", "PLUS"].includes(findings.cylinderConvention))
    throw new Error("Record the cylinder convention in the exam before copying to a prescription.");
  const result: Findings = {};
  for (const eye of eyes) {
    for (const key of ["sphere", "cylinder", "axis", ...(includeAdd ? ["add"] : [])]) {
      const raw = findings[`${key}${eye}`]?.trim();
      if (!raw) {
        if (key === "sphere") throw new Error(`${eye}: manifest sphere is missing.`);
        continue;
      }
      if (!/^[+-]?\d+(?:\.\d+)?$/.test(raw.replace("−", "-")))
        throw new Error(`${eye}: review the ${key} value in the exam before copying.`);
      result[`${eye}.${key}`] = raw;
    }
    const c = Number(result[`${eye}.cylinder`]?.replace("−", "-"));
    if (
      (findings.cylinderConvention === "PLUS" && c < 0) ||
      (findings.cylinderConvention === "MINUS" && c > 0)
    )
      throw new Error(`${eye}: cylinder sign conflicts with the exam convention.`);
    if (
      c &&
      (!result[`${eye}.axis`] ||
        !Number.isInteger(Number(result[`${eye}.axis`])) ||
        Number(result[`${eye}.axis`]) < 1 ||
        Number(result[`${eye}.axis`]) > 180)
    )
      throw new Error(`${eye}: review the manifest axis before copying.`);
  }
  return result;
}

export function refractionFindingLabel(key: string) {
  if (key === "cylinderConvention") return "Cylinder convention";
  const labels: Record<string, string> = {
    sphere: "Sphere",
    cylinder: "Cylinder",
    axis: "Axis",
    kFlat: "K flat",
    kSteep: "K steep",
    add: "Near add",
  };
  const eye = key.slice(-2),
    base = key.slice(0, -2);
  return labels[base] ? `${eye} · ${labels[base]}` : key;
}
