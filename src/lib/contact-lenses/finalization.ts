import { z } from "zod";
import { Prisma } from "@prisma/client";
import { audit, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { issuePrescriptionTx } from "../services";
import { rxAccess, fingerprint } from "../prescriptions/lifecycle";
import { trialFields } from "./contract";
import { fittingRecordTx } from "./service";
const selection = z.strictObject({
  trialId: z.string().min(1).max(200),
  trialVersion: z.number().int().positive(),
  followUpId: z.string().max(200),
  noFollowUpReason: z.string().trim().max(1000),
});
export const finalizationInput = z.strictObject({
  patientId: z.string().min(1).max(200),
  episodeId: z.string().min(1).max(200),
  episodeVersion: z.number().int().positive(),
  basisFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  operationKey: z.uuid(),
  eyes: z.strictObject({ OD: selection, OS: selection }),
  final: z.strictObject({
    expiresAt: z.iso.date(),
    medicalReason: z.string().max(3000),
    parameters: z.unknown(),
  }),
  reason: z.string().trim().min(3).max(1000),
  adjustmentReason: z.string().trim().max(1000),
  reviewed: z.literal(true),
});
export async function finalizeFitting(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => finalizeFittingTx(tx, ctx, input));
}
export async function finalizeFittingTx(
  tx: Tx,
  ctx: Context,
  input: unknown,
  demoProvenance?: Prisma.InputJsonValue,
) {
  const d = finalizationInput.parse(input),
    commandFingerprint = fingerprint(d);

  await rxAccess(tx, ctx, "sign");
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":finalize-operation:" + ctx.userId + ":" + d.operationKey}))`;
  const prior = await tx.contactLensFinalization.findUnique({
    where: {
      practiceId_actorId_operationKey: {
        practiceId: ctx.practiceId,
        actorId: ctx.userId,
        operationKey: d.operationKey,
      },
    },
  });
  if (prior) {
    if (prior.fingerprint !== commandFingerprint)
      throw new Error("This retry key was already used for different finalization details.");
    return { prescriptionId: prior.prescriptionId };
  }
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":fitting:" + d.episodeId}))`;
  const record = await fittingRecordTx(tx, ctx, d.patientId),
    e = record.episodes.find((e) => e.id === d.episodeId);
  if (!e || e.version !== d.episodeVersion || e.basisFingerprint !== d.basisFingerprint)
    throw new Error(
      "Fitting evidence changed. Reload and review before issuing; your entered values remain here.",
    );
  if (e.finalization)
    throw new Error(
      "This fitting already has an issued prescription. Open that prescription for a correction or replacement.",
    );
  if (!["OPEN", "CLOSED"].includes(e.state))
    throw new Error("Only an open or closed fitting can be reviewed for finalization.");
  const eyes: Record<string, unknown> = {},
    copied: Record<string, unknown> = {};
  for (const eye of ["OD", "OS"] as const) {
    const selected = d.eyes[eye],
      trial = e.trials.find((t) => t.id === selected.trialId);
    if (
      !trial ||
      trial.version !== selected.trialVersion ||
      trial.fields.eye !== eye ||
      trial.fields.state !== "ACTIVE"
    )
      throw new Error(`${eye}: review a current active trial for this eye.`);
    const followUp = selected.followUpId
      ? e.events.find(
          (event) =>
            event.id === selected.followUpId &&
            event.kind === "FOLLOW_UP" &&
            event.payload.trialId === trial.id &&
            event.payload.trialVersion === trial.version &&
            !e.voided.includes(event.id),
        )
      : undefined;
    if (selected.followUpId && !followUp)
      throw new Error(`${eye}: review an unvoided follow-up for the selected trial version.`);
    if (!followUp && selected.noFollowUpReason.trim().length < 3)
      throw new Error(`${eye}: document why no follow-up evidence is used.`);
    if (followUp && selected.noFollowUpReason)
      throw new Error(`${eye}: choose follow-up evidence or a no-follow-up reason.`);
    eyes[eye] = {
      trial,
      followUpId: followUp?.id ?? "",
      followUp: followUp ?? null,
      noFollowUpReason: selected.noFollowUpReason,
    };
    copied[eye] = Object.fromEntries(
      ["sphere", "cylinder", "axis", "add", "brand", "baseCurve", "diameter"].map((k) => [
        k,
        trial.fields[k as keyof typeof trial.fields],
      ]),
    );
  }
  const { prescriptionSchema } = await import("../clinical");
  const final = prescriptionSchema.parse({
    ...d.final,
    patientId: d.patientId,
    kind: "CONTACT_LENS",
  });
  for (const eye of ["OD", "OS"] as const) {
    const trial = e.trials.find((t) => t.id === d.eyes[eye].trialId)!;
    trialFields.parse({ ...trial.fields, ...final.parameters[eye] });
  }
  if (
    fingerprint({ OD: final.parameters.OD, OS: final.parameters.OS }) !== fingerprint(copied) &&
    d.adjustmentReason.length < 3
  )
    throw new Error("Explain any final lens values adjusted from the selected trials.");
  const sourceSnapshot = {
    episodeId: e.id,
    episodeVersion: e.version,
    episodeTitle: e.title,
    basisFingerprint: e.basisFingerprint,
    eyes,
    reviewerId: ctx.userId,
    reviewerName: ctx.name,
    reason: d.reason,
    adjustmentReason: d.adjustmentReason,
  } as Prisma.InputJsonObject;
  const rx = await issuePrescriptionTx(
    tx,
    ctx,
    final,
    undefined,
    undefined,
    sourceSnapshot,
    demoProvenance,
  );
  await tx.contactLensFinalization.create({
    data: {
      practiceId: ctx.practiceId,
      patientId: d.patientId,
      episodeId: e.id,
      episodeVersion: e.version,
      prescriptionId: rx.id,
      basisFingerprint: e.basisFingerprint,
      sourceSnapshot,
      reason: d.reason,
      actorId: ctx.userId,
      actorName: ctx.name,
      operationKey: d.operationKey,
      fingerprint: commandFingerprint,
    },
  });
  await audit(tx, ctx, "PRESCRIPTION_FITTING_FINALIZED", "Prescription", rx.id, {
    episodeId: e.id,
    version: e.version,
    reason: d.reason,
  });
  return { prescriptionId: rx.id };
}
