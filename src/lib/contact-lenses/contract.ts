import { z } from "zod";
const text = (n: number) => z.string().trim().max(n);
const power = z
  .string()
  .trim()
  .max(20)
  .refine(
    (s) =>
      /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(s.replace("−", "-")) &&
      Math.abs(Number(s.replace("−", "-"))) <= 40,
    "Enter a power between −40 and +40.",
  );
const optionalPower = z.union([z.literal(""), power]);
export const trialFields = z
  .strictObject({
    eye: z.enum(["OD", "OS"]),
    brand: text(200).min(2),
    sphere: power,
    cylinder: optionalPower,
    axis: text(3),
    add: optionalPower,
    baseCurve: text(20)
      .min(1)
      .refine(
        (s) => /^\d+(\.\d+)?$/.test(s) && Number(s) > 0 && Number(s) < 30,
        "Enter a positive base curve in mm.",
      ),
    diameter: text(20)
      .min(1)
      .refine(
        (s) => /^\d+(\.\d+)?$/.test(s) && Number(s) > 0 && Number(s) < 30,
        "Enter a positive diameter in mm.",
      ),
    design: text(200),
    wearSchedule: text(300),
    replacementSchedule: text(300),
    notes: text(2000),
    state: z.enum(["ACTIVE", "DISCONTINUED"]),
  })
  .superRefine((d, c) => {
    if (d.axis && (!/^\d+$/.test(d.axis) || Number(d.axis) < 1 || Number(d.axis) > 180))
      c.addIssue({ code: "custom", message: "Axis must be between 1 and 180." });
    if (d.cylinder && Number(d.cylinder.replace("−", "-")) !== 0 && !d.axis)
      c.addIssue({ code: "custom", message: "Axis is required for nonzero cylinder." });
  });
const base = {
  patientId: text(200).min(1),
  episodeId: text(200),
  version: z.number().int().nonnegative(),
  operationKey: z.uuid(),
  encounterId: text(200).min(1),
  encounterVersion: z.number().int().positive(),
  reason: text(1000).min(3),
  reviewed: z.literal(true),
};
export const fittingInput = z.discriminatedUnion("kind", [
  z.strictObject({ ...base, kind: z.literal("OPEN"), title: text(160).min(3) }),
  z.strictObject({
    ...base,
    kind: z.literal("TRIAL"),
    trialId: text(200),
    trialVersion: z.number().int().nonnegative(),
    fields: trialFields,
  }),
  z.strictObject({
    ...base,
    kind: z.literal("DISPENSE"),
    trialId: text(200).min(1),
    trialVersion: z.number().int().positive(),
    dispensedOn: z.iso.date(),
    quantity: z.number().int().min(1).max(365),
    instructions: text(2000).min(3),
  }),
  z.strictObject({
    ...base,
    kind: z.literal("FOLLOW_UP"),
    trialId: text(200).min(1),
    trialVersion: z.number().int().positive(),
    seenOn: z.iso.date(),
    comfort: z.enum(["GOOD", "FAIR", "POOR", "NOT_ASSESSED"]),
    vision: text(200),
    fit: text(1000),
    assessment: text(3000).min(3),
    overRefraction: text(1000).default(""),
    outcome: z.enum(["CONTINUE", "CHANGE_TRIAL", "DISCONTINUE", "REVIEW_NEEDED"]),
    nextFollowUpOn: z.union([z.literal(""), z.iso.date()]),
  }),
  z.strictObject({
    ...base,
    kind: z.literal("STATUS"),
    state: z.enum(["OPEN", "PAUSED", "CLOSED", "ENTERED_IN_ERROR"]),
  }),
  z.strictObject({ ...base, kind: z.literal("VOID_RECORD"), eventId: text(200).min(1) }),
]);
export type FittingInput = z.infer<typeof fittingInput>;
export type TrialFields = z.infer<typeof trialFields>;
export type FittingEvent = {
  id: string;
  episodeId: string;
  version: number;
  kind: string;
  payload: Record<string, unknown>;
  reason: string;
  actorId: string;
  actorName: string;
  createdAt: string;
  encounterId: string;
  encounterSnapshot: {
    id: string;
    version: number;
    status: string;
    createdAt: string;
    clinicalOn?: string | null;
  };
};
export type Trial = { id: string; version: number; fields: TrialFields; eventId: string };
export function fittingEpisode(events: FittingEvent[]) {
  const first = events[0],
    trials = new Map<string, Trial>();
  let state = "OPEN";
  for (const e of events) {
    if (e.kind === "TRIAL")
      trials.set(String(e.payload.trialId), {
        id: String(e.payload.trialId),
        version: Number(e.payload.trialVersion),
        fields: e.payload.fields as TrialFields,
        eventId: e.id,
      });
    if (e.kind === "STATUS") state = String(e.payload.state);
  }
  const voided = new Set(
    events.filter((e) => e.kind === "VOID_RECORD").map((e) => String(e.payload.eventId)),
  );
  return {
    id: first.episodeId,
    title: String(first.payload.title),
    version: events.at(-1)!.version,
    state,
    trials: [...trials.values()],
    events,
    voided: [...voided],
  };
}
export type FittingEpisode = ReturnType<typeof fittingEpisode>;
export type FittingWorkspace = {
  patientId: string;
  today: string;
  canManage: boolean;
  canDispense: boolean;
  episodes: (FittingEpisode & {
    basisFingerprint: string;
    finalization: {
      prescriptionId: string;
      episodeVersion: number;
      actorName: string;
      createdAt: string;
      prescriptionState: string;
    } | null;
  })[];
  encounters: {
    id: string;
    version: number;
    status: string;
    createdAt: string;
    clinicalOn?: string | null;
  }[];
};
