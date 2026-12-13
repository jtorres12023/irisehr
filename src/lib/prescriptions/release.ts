import { z } from "zod";
import { Prisma } from "@prisma/client";
import { audit, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { todayKey } from "../format";
import { releasePrescriptionTx } from "../services";
import {
  rxAccess,
  prescriptionStates,
  prescriptionBasis,
  fingerprint,
  lockPrescription,
} from "./lifecycle";
export const releaseFilters = z.object({
  q: z.string().trim().max(100).default(""),
  kind: z.enum(["ALL", "SPECTACLE", "CONTACT_LENS"]).default("ALL"),
  state: z.enum(["PENDING", "RECORDED"]).default("PENDING"),
  page: z.coerce.number().int().min(1).max(100000).default(1),
});
export async function releaseQueue(ctx: Context, input: unknown) {
  const f = releaseFilters.parse(input);
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await rxAccess(tx, ctx, "patients");
      const words = f.q.split(/\s+/).filter(Boolean);
      const where: Prisma.PrescriptionWhereInput = {
        practiceId: ctx.practiceId,
        disposition: { is: null },
        expiresAt: { gte: new Date(todayKey(ctx.timezone) + "T00:00:00.000Z") },
        ...(f.kind === "ALL" ? {} : { kind: f.kind }),
        release: f.state === "PENDING" ? { is: null } : { isNot: null },
        ...(words.length
          ? {
              patient: {
                AND: words.map((word) => ({
                  OR: [
                    { firstName: { contains: word, mode: "insensitive" as const } },
                    { lastName: { contains: word, mode: "insensitive" as const } },
                    { mrn: { contains: word, mode: "insensitive" as const } },
                  ],
                })),
              },
            }
          : {}),
      };
      const total = await tx.prescription.count({ where });
      const rows = await tx.prescription.findMany({
        where,
        select: {
          id: true,
          kind: true,
          issuedAt: true,
          expiresAt: true,
          providerName: true,
          patient: { select: { firstName: true, lastName: true, mrn: true, dateOfBirth: true } },
          release: { select: { outcome: true, releasedAt: true } },
        },
        orderBy: [{ issuedAt: f.state === "PENDING" ? "asc" : "desc" }, { id: "asc" }],
        skip: (f.page - 1) * 25,
        take: 25,
      });
      await audit(tx, ctx, "PRESCRIPTION_RELEASE_QUEUE_VIEWED", "Practice", ctx.practiceId);
      return { filters: f, total, rows, pages: Math.ceil(total / 25) };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export async function handoffRecordTx(tx: Tx, ctx: Context, id: string) {
  await rxAccess(tx, ctx, "patients");
  const row = await tx.prescription.findFirst({
    where: { practiceId: ctx.practiceId, id },
    include: { release: true },
  });
  if (!row) return null;
  const states = await prescriptionStates(tx, ctx, [row]),
    disposition = await tx.prescriptionDisposition.findUnique({
      where: { practiceId_prescriptionId: { practiceId: ctx.practiceId, prescriptionId: id } },
    });
  const witness = row.release
    ? await tx.auditEvent.findFirst({
        where: {
          practiceId: ctx.practiceId,
          entityType: "Prescription",
          entityId: id,
          action: "PRESCRIPTION_RELEASED",
          actorId: row.release.witnessId,
        },
        select: { actorName: true },
        orderBy: { createdAt: "asc" },
      })
    : null;
  const snapshot = row.issuedSnapshot as Record<string, unknown>;
  return {
    ...row,
    issuedSnapshot: {
      patient: snapshot.patient,
      practice: snapshot.practice,
      provider: snapshot.provider,
    },
    state: states[id],
    replacementId: disposition?.replacementId ?? null,
    witnessName: witness?.actorName ?? row.release?.witnessId ?? null,
    releaseBasis: prescriptionBasis(row),
  };
}
export const releaseInput = z.strictObject({
  prescriptionId: z.string().min(1).max(200),
  basisFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  operationKey: z.uuid(),
  outcome: z.enum(["ACKNOWLEDGED", "REFUSED"]),
  acknowledgment: z.string().trim().min(3).max(2000),
  reviewed: z.literal(true),
});
export async function recordPrescriptionRelease(ctx: Context, input: unknown) {
  const d = releaseInput.parse(input),
    fp = fingerprint(d);
  return inPractice(ctx.practiceId, async (tx) => {
    await rxAccess(tx, ctx, "patients");
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":release-operation:" + ctx.userId + ":" + d.operationKey}))`;
    const prior = await tx.prescriptionReleaseOperation.findUnique({
      where: {
        practiceId_actorId_operationKey: {
          practiceId: ctx.practiceId,
          actorId: ctx.userId,
          operationKey: d.operationKey,
        },
      },
    });
    if (prior) {
      if (prior.fingerprint !== fp)
        throw new Error("This retry key was already used for different release details.");
      return { prescriptionId: prior.prescriptionId };
    }
    await lockPrescription(tx, ctx.practiceId, d.prescriptionId);
    const rx = await handoffRecordTx(tx, ctx, d.prescriptionId);
    if (!rx) throw new Error("Prescription not found.");
    if (rx.state !== "CURRENT") throw new Error("Only current prescriptions may be released.");
    if (rx.releaseBasis !== d.basisFingerprint)
      throw new Error("Release evidence changed. Reload and review before recording delivery.");
    await releasePrescriptionTx(tx, ctx, rx.id, d.outcome, d.acknowledgment);
    await tx.prescriptionReleaseOperation.create({
      data: {
        practiceId: ctx.practiceId,
        actorId: ctx.userId,
        operationKey: d.operationKey,
        prescriptionId: rx.id,
        fingerprint: fp,
      },
    });
    return { prescriptionId: rx.id };
  });
}
