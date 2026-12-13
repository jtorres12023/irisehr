import { z } from "zod";
import { randomUUID } from "node:crypto";
import { audit, type Context } from "../auth";
import { inPractice } from "../db";
import { issuePrescriptionTx } from "../services";
import { fingerprint, prescriptionBasis, rxAccess, lockPrescription } from "./lifecycle";
const common = {
  prescriptionId: z.string().min(1),
  operationKey: z.uuid(),
  basisFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  reason: z.string().trim().min(3).max(2000),
  reviewed: z.literal(true),
};
export const correctionSchema = z.discriminatedUnion("kind", [
  z.object({ ...common, kind: z.literal("VOID") }).strict(),
  z
    .object({
      ...common,
      kind: z.literal("REPLACE"),
      replacement: z
        .object({ expiresAt: z.string(), medicalReason: z.string(), parameters: z.unknown() })
        .strict(),
    })
    .strict(),
]);
export async function correctPrescription(ctx: Context, input: unknown) {
  const data = correctionSchema.parse(input),
    payloadFingerprint = fingerprint(data);
  return inPractice(ctx.practiceId, async (tx) => {
    await rxAccess(tx, ctx, "sign");
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":rx-operation:" + ctx.userId + ":" + data.operationKey}))`;
    const previous = await tx.prescriptionCorrectionOperation.findUnique({
      where: {
        practiceId_actorId_operationKey: {
          practiceId: ctx.practiceId,
          actorId: ctx.userId,
          operationKey: data.operationKey,
        },
      },
    });
    if (previous) {
      if (previous.fingerprint !== payloadFingerprint)
        throw new Error("This retry key was already used for a different correction.");
      return previous.result as { prescriptionId: string; replacementId: string | null };
    }
    const old = await tx.prescription.findFirst({
      where: { practiceId: ctx.practiceId, id: data.prescriptionId },
      include: { release: true },
    });
    if (!old) throw new Error("Prescription not found.");
    // Compatible with paper-handoff FK audit links; conflicts with portal patient locks.
    await tx.$queryRaw`SELECT id FROM "Patient" WHERE "practiceId"=${ctx.practiceId} AND id=${old.patientId} FOR NO KEY UPDATE`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":rx-patient:" + old.patientId}))`;
    await lockPrescription(tx, ctx.practiceId, old.id);
    const source = await tx.prescription.findFirstOrThrow({
      where: { practiceId: ctx.practiceId, id: old.id },
      include: { release: true },
    });
    const disposition = await tx.prescriptionDisposition.findUnique({
      where: { practiceId_prescriptionId: { practiceId: ctx.practiceId, prescriptionId: old.id } },
    });
    if (disposition)
      throw new Error("This prescription was already corrected. Open its latest record.");
    if (prescriptionBasis(source) !== data.basisFingerprint)
      throw new Error(
        "Prescription release evidence changed. Reload and review it before correcting.",
      );
    const replacement =
      data.kind === "REPLACE"
        ? await issuePrescriptionTx(
            tx,
            ctx,
            { ...data.replacement, patientId: old.patientId, kind: old.kind },
            undefined,
            { prescriptionId: old.id, basisFingerprint: data.basisFingerprint },
          )
        : null;
    const id = randomUUID();
    await tx.prescriptionCorrection.create({
      data: {
        id,
        practiceId: ctx.practiceId,
        patientId: old.patientId,
        prescriptionId: old.id,
        replacementId: replacement?.id,
        kind: data.kind,
        reason: data.reason,
        basisFingerprint: data.basisFingerprint,
        actorId: ctx.userId,
        actorName: ctx.name,
      },
    });
    await tx.prescriptionDisposition.create({
      data: {
        id,
        practiceId: ctx.practiceId,
        prescriptionId: old.id,
        replacementId: replacement?.id,
        kind: data.kind,
      },
    });
    await audit(
      tx,
      ctx,
      data.kind === "VOID" ? "PRESCRIPTION_VOIDED" : "PRESCRIPTION_REPLACED",
      "Prescription",
      old.id,
      { reason: data.reason, replacementId: replacement?.id ?? "", correctionId: id },
    );
    const result = { prescriptionId: old.id, replacementId: replacement?.id ?? null };
    await tx.prescriptionCorrectionOperation.create({
      data: {
        practiceId: ctx.practiceId,
        actorId: ctx.userId,
        operationKey: data.operationKey,
        fingerprint: payloadFingerprint,
        result,
      },
    });
    return result;
  });
}
