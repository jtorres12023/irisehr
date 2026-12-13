import { patientLock } from "../billing/service";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { formatInTimeZone } from "date-fns-tz";
import { authorize, audit, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { assertWorkStaff } from "../work/access";
import { hash } from "../accounting/sources";
import { problemInput, problemReviewInput } from "./contract";
export async function problemAccess(tx: Tx, ctx: Context, write = false) {
  await authorize(ctx, write ? "sign" : "readChart");
  await assertWorkStaff(tx, ctx);
  await tx.$executeRaw`SELECT set_config('app.problem_actor_id',${ctx.userId},true)`;
  const portal = await tx.$queryRaw<
    { value: string | null }[]
  >`SELECT current_setting('app.portal_patient_id',true) AS value`;
  if (portal[0]?.value)
    throw new Error("Patient portal sessions cannot access the clinical problem list.");
}
export async function problemState(tx: Tx, ctx: Context, patientId: string) {
  const patient = await tx.patient.findFirst({
    where: { practiceId: ctx.practiceId, id: patientId },
    select: { id: true },
  });
  if (!patient) throw new Error("Patient not found.");
  const revisions = await tx.patientProblemRevision.findMany({
    where: { practiceId: ctx.practiceId, patientId },
    orderBy: [{ version: "desc" }, { id: "asc" }],
    take: 5001,
  });
  if (revisions.length > 5000)
    throw new Error(
      "Problem history exceeds the 5,000-revision review limit; no partial list was returned.",
    );
  const current = revisions
    .filter((r, i, a) => a.findIndex((n) => n.problemId === r.problemId) === i)
    .sort((a, b) => a.label.localeCompare(b.label) || a.problemId.localeCompare(b.problemId));
  if (current.length > 500) throw new Error("Problem list exceeds the 500-entry review limit.");
  const basisFingerprint = hash(
    current
      .map((r) => ({ id: r.id, problemId: r.problemId, version: r.version }))
      .sort((a, b) => a.problemId.localeCompare(b.problemId)),
  );
  const reviews = await tx.patientProblemReview.findMany({
    where: { practiceId: ctx.practiceId, patientId },
    orderBy: { version: "desc" },
    take: 20,
  });
  return {
    current,
    revisions,
    basisFingerprint,
    review: reviews[0] || null,
    reviews,
    reviewCurrent: !!reviews[0] && reviews[0].basisFingerprint === basisFingerprint,
  };
}
export function encounterProblemSource(
  e: {
    id: string;
    version: number;
    signedAt: Date | null;
    signedBy: string | null;
    signedSnapshot: Prisma.JsonValue;
  },
  field: "DIAGNOSIS" | "ASSESSMENT",
) {
  const s = e.signedSnapshot as {
    encounter?: { diagnosis?: string; findings?: { assessment?: string } };
  } | null;
  const text = field === "DIAGNOSIS" ? s?.encounter?.diagnosis : s?.encounter?.findings?.assessment;
  if (typeof text !== "string" || !text.trim())
    throw new Error("This signed encounter has no recorded text in the selected source field.");
  const snapshot = {
    encounterId: e.id,
    encounterVersion: e.version,
    field,
    text,
    signedAt: e.signedAt?.toISOString() || null,
    signedBy: e.signedBy,
  };
  return { ...snapshot, fingerprint: hash(snapshot) };
}
export async function problemWorkspace(ctx: Context, patientId: string) {
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await problemAccess(tx, ctx);
      const state = await problemState(tx, ctx, patientId);
      const signed = await tx.encounter.findMany({
        where: { practiceId: ctx.practiceId, patientId, status: "SIGNED" },
        orderBy: [{ signedAt: "desc" }, { id: "desc" }],
        take: 100,
        select: { id: true, version: true, signedAt: true, signedBy: true, signedSnapshot: true },
      });
      const sources = signed.flatMap((e) =>
        (["DIAGNOSIS", "ASSESSMENT"] as const).flatMap((field) => {
          try {
            return [encounterProblemSource(e, field)];
          } catch {
            return [];
          }
        }),
      );
      await audit(tx, ctx, "PATIENT_PROBLEMS_VIEWED", "Patient", patientId);
      const revision = (r: (typeof state.current)[number]) => ({
        ...r,
        createdAt: r.createdAt.toISOString(),
      });
      const review = (r: (typeof state.reviews)[number]) => ({
        ...r,
        createdAt: r.createdAt.toISOString(),
      });
      return {
        ...state,
        current: state.current.map(revision),
        revisions: state.revisions.map(revision),
        review: state.review ? review(state.review) : null,
        reviews: state.reviews.map(review),
        patientId,
        sources,
        canEdit: ctx.roles.includes("OPTOMETRIST"),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export type ProblemWorkspace = Awaited<ReturnType<typeof problemWorkspace>>;
export async function clinicalChartMutation(
  ctx: Context,
  d: { patientId: string; operationKey: string; reason: string },
  kind: string,
  work: (tx: Tx, now: Date) => Promise<{ id: string }>,
) {
  return inPractice(ctx.practiceId, (tx) => clinicalChartMutationTx(tx, ctx, d, kind, work));
}
export async function clinicalChartMutationTx(
  tx: Tx,
  ctx: Context,
  d: { patientId: string; operationKey: string; reason: string },
  kind: string,
  work: (tx: Tx, now: Date) => Promise<{ id: string }>,
) {
  await problemAccess(tx, ctx, true);
  await patientLock(tx, ctx, d.patientId);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":problems:" + d.patientId}))`;
  await problemAccess(tx, ctx, true);
  const fp = hash({ kind, d }),
    old = await tx.patientProblemOperation.findFirst({
      where: { practiceId: ctx.practiceId, actorId: ctx.userId, operationKey: d.operationKey },
    });
  if (old) {
    if (old.fingerprint !== fp)
      throw new Error("This request key was used for different clinical chart details.");
    return old.result as { id: string };
  }
  const now = (
    await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AT TIME ZONE 'UTC' AS now`
  )[0].now;
  const r = await work(tx, now);
  await tx.patientProblemOperation.create({
    data: {
      practiceId: ctx.practiceId,
      patientId: d.patientId,
      actorId: ctx.userId,
      operationKey: d.operationKey,
      fingerprint: fp,
      result: r,
      createdAt: now,
    },
  });
  await audit(tx, ctx, kind, "Patient", d.patientId, { revisionId: r.id, reason: d.reason });
  return r;
}
export async function savePatientProblem(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => savePatientProblemTx(tx, ctx, input));
}
export async function savePatientProblemTx(tx: Tx, ctx: Context, input: unknown) {
  const d = problemInput.parse(input);
  return clinicalChartMutationTx(tx, ctx, d, "PATIENT_PROBLEM_CHANGED", async (tx, now) => {
    const s = await problemState(tx, ctx, d.patientId),
      previous = d.problemId ? s.current.find((p) => p.problemId === d.problemId) : null;
    if (d.problemId ? !previous || previous.version !== d.version : d.version !== 0)
      throw new Error(
        "Problem changed. Reload and review the latest version; your draft has been kept.",
      );
    if (previous?.status === "ENTERED_IN_ERROR")
      throw new Error("An entry marked in error retains its history. Add a new problem if needed.");
    const today = formatInTimeZone(now, ctx.timezone, "yyyy-MM-dd");
    if ([d.fields.onsetOn, d.fields.resolvedOn].some((x) => x && x > today))
      throw new Error("Problem dates cannot be in the future.");
    if (!previous && d.fields.status === "ENTERED_IN_ERROR")
      throw new Error("Add a problem before marking an existing entry in error.");
    let sourceEncounterId = previous?.sourceEncounterId || null,
      sourceField = previous?.sourceField || d.sourceField,
      sourceSnapshot = previous?.sourceSnapshot || {};
    if (previous) {
      if (
        d.sourceEncounterId !== (previous.sourceEncounterId || "") ||
        d.sourceField !== previous.sourceField
      )
        throw new Error(
          "Keep the original source; use a review encounter to add supporting evidence.",
        );
    } else if (d.sourceField !== "MANUAL") {
      const e = await tx.encounter.findFirst({
        where: {
          id: d.sourceEncounterId,
          practiceId: ctx.practiceId,
          patientId: d.patientId,
          status: "SIGNED",
        },
      });
      if (!e) throw new Error("Choose a signed source encounter for this patient.");
      const snapshot = encounterProblemSource(e, d.sourceField);
      if (snapshot.fingerprint !== d.sourceFingerprint)
        throw new Error("Source evidence changed. Reload and review the signed source.");
      sourceEncounterId = e.id;
      sourceSnapshot = snapshot;
    } else if (d.sourceEncounterId || d.sourceFingerprint)
      throw new Error("Manual entries cannot claim an encounter source.");
    if (
      d.reviewEncounterId &&
      !(await tx.encounter.findFirst({
        where: {
          id: d.reviewEncounterId,
          practiceId: ctx.practiceId,
          patientId: d.patientId,
          status: "SIGNED",
        },
      }))
    )
      throw new Error("Choose a signed review encounter for this patient.");
    if (
      s.current.some(
        (p) =>
          p.problemId !== d.problemId &&
          p.status === "ACTIVE" &&
          d.fields.status === "ACTIVE" &&
          p.eye === d.fields.eye &&
          (p.label.toLowerCase() === d.fields.label.toLowerCase() ||
            (!!d.fields.code && p.code.toLowerCase() === d.fields.code.toLowerCase())),
      )
    )
      throw new Error(
        "An active problem with this label or code and laterality already exists. Review that entry instead.",
      );
    if (s.revisions.length >= 5000 || (!previous && s.current.length >= 500))
      throw new Error(
        "Problem history has reached its review limit; no additional entry was saved.",
      );
    const id = randomUUID();
    await tx.patientProblemRevision.create({
      data: {
        id,
        practiceId: ctx.practiceId,
        patientId: d.patientId,
        problemId: previous?.problemId || id,
        version: (previous?.version || 0) + 1,
        supersedesId: previous?.id || null,
        ...d.fields,
        sourceEncounterId,
        sourceField,
        sourceSnapshot: sourceSnapshot as Prisma.InputJsonValue,
        reviewEncounterId: d.reviewEncounterId || null,
        reason: d.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
        createdAt: now,
      },
    });
    return { id };
  });
}
export async function reviewPatientProblems(ctx: Context, input: unknown) {
  const d = problemReviewInput.parse(input);
  return clinicalChartMutation(ctx, d, "PATIENT_PROBLEMS_REVIEWED", async (tx, now) => {
    const s = await problemState(tx, ctx, d.patientId);
    if (s.basisFingerprint !== d.basisFingerprint)
      throw new Error("Problem list changed. Review the current list again.");
    if (d.state === "NO_ACTIVE_PROBLEMS" && s.current.some((p) => p.status === "ACTIVE"))
      throw new Error("Resolve active entries before recording no active problems.");
    const r = await tx.patientProblemReview.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: d.patientId,
        version: (s.review?.version || 0) + 1,
        basisFingerprint: s.basisFingerprint,
        state: d.state,
        reason: d.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
        createdAt: now,
      },
    });
    return { id: r.id };
  });
}

export async function patientProblemRecord(ctx: Context, patientId: string) {
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await problemAccess(tx, ctx);
      const state = await problemState(tx, ctx, patientId),
        reviews = await tx.patientProblemReview.findMany({
          where: { practiceId: ctx.practiceId, patientId },
          orderBy: { version: "asc" },
          take: 5001,
        });
      if (reviews.length > 5000)
        throw new Error("Complete problem-review history exceeds the export limit.");
      return { ...state, reviews };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
