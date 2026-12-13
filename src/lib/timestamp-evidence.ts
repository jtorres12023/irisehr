import { Prisma } from "@prisma/client";
import { z } from "zod";
import { authorize, type Context } from "./auth";
import { inPractice, type Tx } from "./db";
import { interpretStoredEventTime } from "./event-time";

export async function revisionTimeEvidenceTx(
  tx: Tx,
  practiceId: string,
  revisions: { id: string; createdAt: Date }[],
) {
  const result: Record<
    string,
    {
      status: string;
      originalValue: string;
      interpretedAt: string | null;
      entry: {
        id: string;
        kind: string;
        basisZone: string | null;
        sourceHash: string;
        reason: string;
        evidence: string;
        recordedBy: string;
        createdAt: string;
        version: number;
        supersedesId: string | null;
      } | null;
    }
  > = {};
  if (!revisions.length) return result;
  const ids = revisions.map((r) => r.id);
  const hashes = await tx.$queryRaw<{ id: string; hash: string }[]>(
    Prisma.sql`SELECT id,encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),'hex') AS hash FROM "AppointmentRevision" r WHERE "practiceId"=${practiceId} AND id IN (${Prisma.join(ids)})`,
  );
  const rows = await tx.timestampEvidence.findMany({
    where: {
      practiceId,
      sourceTable: "AppointmentRevision",
      sourceColumn: "createdAt",
      sourceRecordId: { in: ids },
    },
    orderBy: { version: "desc" },
  });
  for (const r of revisions) {
    const row = rows.find((e) => e.sourceRecordId === r.id),
      valid = row && row.sourceHash === hashes.find((h) => h.id === r.id)?.hash;
    result[r.id] = {
      status: row ? (valid ? row.kind : "SOURCE_CHANGED") : "MISSING",
      originalValue: row?.originalValue || r.createdAt.toISOString().slice(0, -1),
      interpretedAt: valid ? row.interpretedAt?.toISOString() || null : null,
      entry: row
        ? {
            id: row.id,
            kind: row.kind,
            basisZone: row.basisZone,
            sourceHash: row.sourceHash,
            reason: row.reason,
            evidence: row.evidence,
            recordedBy: row.recordedBy,
            createdAt: row.createdAt.toISOString(),
            version: row.version,
            supersedesId: row.supersedesId,
          }
        : null,
    };
  }
  return result;
}
export async function timestampIntegrity(ctx: Context) {
  await authorize(ctx, "audit");
  return inPractice(ctx.practiceId, async (tx) => ({
    policies: await tx.eventTimestampPolicy.findMany({
      orderBy: [{ sourceTable: "asc" }, { sourceColumn: "asc" }],
    }),
    states: await tx.$queryRaw<{ kind: string; count: number }[]>(
      Prisma.sql`SELECT kind,COUNT(*)::integer AS count FROM (SELECT DISTINCT ON ("sourceTable","sourceColumn","sourceRecordId") kind FROM "TimestampEvidence" WHERE "practiceId"=${ctx.practiceId} ORDER BY "sourceTable","sourceColumn","sourceRecordId",version DESC) current_evidence GROUP BY kind ORDER BY kind`,
    ),
  }));
}
export const timestampReviewSchema = z
  .object({
    operationKey: z.string().uuid(),
    practiceId: z.string().min(1),
    revisionId: z.string().min(1),
    expectedSourceHash: z.string().regex(/^[a-f0-9]{64}$/),
    expectedPreviousId: z.string().min(1),
    basisZone: z.string().min(1),
    reason: z.string().trim().min(10).max(2000),
    evidence: z.string().trim().min(20).max(10000),
    recordedBy: z.string().trim().min(3).max(200),
  })
  .strict();
/** Owner-only investigation tool; the app role has SELECT only and no HTTP write endpoint. */
export async function investigateRevisionTimeTx(tx: Tx, input: unknown, apply = false) {
  const d = timestampReviewSchema.parse(input);
  const [role] = await tx.$queryRaw<{ role: string }[]>`SELECT current_user AS role`;
  if (role.role === "iris_app")
    throw new Error("Timestamp interpretations require the owner investigation tool.");
  const existing = await tx.timestampEvidence.findUnique({ where: { id: d.operationKey } });
  if (existing) {
    if (
      existing.kind !== "INVESTIGATED" ||
      existing.practiceId !== d.practiceId ||
      existing.sourceRecordId !== d.revisionId ||
      existing.sourceHash !== d.expectedSourceHash ||
      existing.basisZone !== d.basisZone ||
      existing.reason !== d.reason ||
      existing.evidence !== d.evidence ||
      existing.recordedBy !== d.recordedBy ||
      existing.supersedesId !== d.expectedPreviousId
    )
      throw new Error("Investigation operation key was reused with different evidence.");
    return {
      applied: true,
      alreadyRecorded: true,
      id: existing.id,
      originalValue: existing.originalValue,
      interpretedAt: existing.interpretedAt!.toISOString(),
    };
  }
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"AppointmentRevision:createdAt:" + d.revisionId}))`;
  const [source] = await tx.$queryRaw<{ hash: string }[]>(
    Prisma.sql`SELECT encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),'hex') AS hash FROM "AppointmentRevision" r WHERE id=${d.revisionId} AND "practiceId"=${d.practiceId}`,
  );
  const prior = await tx.timestampEvidence.findFirst({
    where: {
      practiceId: d.practiceId,
      sourceTable: "AppointmentRevision",
      sourceColumn: "createdAt",
      sourceRecordId: d.revisionId,
    },
    orderBy: { version: "desc" },
  });
  if (
    !source ||
    source.hash !== d.expectedSourceHash ||
    !prior ||
    prior.id !== d.expectedPreviousId ||
    prior.sourceHash !== source.hash
  )
    throw new Error("Original timestamp or evidence chain changed; preserve and review.");
  const interpretedAt = interpretStoredEventTime(prior.originalValue, d.basisZone);
  if (apply)
    await tx.timestampEvidence.create({
      data: {
        id: d.operationKey,
        practiceId: d.practiceId,
        sourceTable: "AppointmentRevision",
        sourceColumn: "createdAt",
        sourceRecordId: d.revisionId,
        sourceHash: source.hash,
        sourceVersion: prior.sourceVersion,
        originalValue: prior.originalValue,
        kind: "INVESTIGATED",
        basisZone: d.basisZone,
        interpretedAt,
        version: prior.version + 1,
        supersedesId: prior.id,
        reason: d.reason,
        evidence: d.evidence,
        recordedBy: d.recordedBy,
      },
    });
  return {
    applied: apply,
    alreadyRecorded: false,
    id: d.operationKey,
    originalValue: prior.originalValue,
    interpretedAt: interpretedAt.toISOString(),
  };
}
