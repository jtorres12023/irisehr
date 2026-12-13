import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { audit, can, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { todayKey } from "../format";
import { rxAccess, fingerprint, prescriptionStates } from "../prescriptions/lifecycle";
import { fittingInput, fittingEpisode, type FittingEvent, type FittingWorkspace } from "./contract";
const limit = 5000;
export async function fittingRecordTx(tx: Tx, ctx: Context, patientId: string) {
  await rxAccess(tx, ctx);
  const rows = await tx.contactLensEvent.findMany({
    where: { practiceId: ctx.practiceId, patientId },
    orderBy: [{ createdAt: "asc" }, { episodeId: "asc" }, { version: "asc" }],
    take: limit + 1,
  });
  if (rows.length > limit)
    throw new Error(
      "Fitting history exceeds the complete-record limit. No partial record was returned.",
    );
  const events = rows.map((row) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
    payload: row.payload as FittingEvent["payload"],
    encounterSnapshot: row.encounterSnapshot as FittingEvent["encounterSnapshot"],
  }));
  const grouped = new Map<string, FittingEvent[]>();
  for (const event of events)
    grouped.set(event.episodeId, [...(grouped.get(event.episodeId) ?? []), event]);
  const finalizations = await tx.contactLensFinalization.findMany({
    where: { practiceId: ctx.practiceId, patientId },
    orderBy: { createdAt: "asc" },
  });
  const issued = await tx.prescription.findMany({
    where: { practiceId: ctx.practiceId, id: { in: finalizations.map((f) => f.prescriptionId) } },
    select: { id: true, expiresAt: true },
  });
  const states = await prescriptionStates(tx, ctx, issued);
  return {
    finalizations: finalizations.map((f) => ({
      ...f,
      createdAt: f.createdAt.toISOString(),
      prescriptionState: states[f.prescriptionId],
    })),
    schemaVersion: 1,
    classification: "TRIAL_ONLY — NOT A FINAL PRESCRIPTION",
    episodes: [...grouped.values()]
      .map((events) => {
        const episode = fittingEpisode(events.sort((a, b) => a.version - b.version)),
          f = finalizations.find((f) => f.episodeId === episode.id);
        return {
          ...episode,
          basisFingerprint: fingerprint(episode.events),
          finalization: f
            ? {
                prescriptionId: f.prescriptionId,
                episodeVersion: f.episodeVersion,
                actorName: f.actorName,
                createdAt: f.createdAt.toISOString(),
                prescriptionState: states[f.prescriptionId],
              }
            : null,
        };
      })
      .reverse(),
  };
}
export async function fittingWorkspace(
  ctx: Context,
  patientId: string,
  requestedEncounterId = "",
): Promise<FittingWorkspace> {
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await rxAccess(tx, ctx);
      if (
        !(await tx.patient.findFirst({
          where: { practiceId: ctx.practiceId, id: patientId },
          select: { id: true },
        }))
      )
        throw new Error("Patient not found.");
      const record = await fittingRecordTx(tx, ctx, patientId);
      const encounters = await tx.encounter.findMany({
        where: { practiceId: ctx.practiceId, patientId },
        select: { id: true, version: true, status: true, createdAt: true, clinicalOn: true },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        take: 100,
      });
      if (requestedEncounterId && !encounters.some((e) => e.id === requestedEncounterId)) {
        const requested = await tx.encounter.findFirst({
          where: { id: requestedEncounterId, practiceId: ctx.practiceId, patientId },
          select: { id: true, version: true, status: true, createdAt: true, clinicalOn: true },
        });
        if (!requested) throw new Error("Linked visit not found.");
        encounters.unshift(requested);
      }
      await audit(tx, ctx, "CONTACT_LENS_FITTINGS_VIEWED", "Patient", patientId);
      return {
        patientId,
        today: todayKey(ctx.timezone),
        canManage: can(ctx, "sign"),
        canDispense: can(ctx, "chart"),
        episodes: record.episodes,
        encounters: encounters.map((e) => ({
          ...e,
          createdAt: e.createdAt.toISOString(),
          clinicalOn: e.clinicalOn?.toISOString() ?? null,
        })),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export async function saveFitting(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => saveFittingTx(tx, ctx, input));
}
export async function saveFittingTx(tx: Tx, ctx: Context, input: unknown) {
  const d = fittingInput.parse(input),
    payloadFingerprint = fingerprint(d);

  await rxAccess(tx, ctx, d.kind === "DISPENSE" ? "readChart" : "sign");
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":fitting-operation:" + ctx.userId + ":" + d.operationKey}))`;
  const prior = await tx.contactLensEvent.findUnique({
    where: {
      practiceId_actorId_operationKey: {
        practiceId: ctx.practiceId,
        actorId: ctx.userId,
        operationKey: d.operationKey,
      },
    },
  });
  if (prior) {
    if (prior.fingerprint !== payloadFingerprint)
      throw new Error("This retry key was used for different fitting details.");
    return { episodeId: prior.episodeId, eventId: prior.id };
  }
  const episodeId = d.kind === "OPEN" ? randomUUID() : d.episodeId;
  if (d.kind === "OPEN" && (d.episodeId || d.version !== 0))
    throw new Error("New fittings must start at version zero.");
  if (!episodeId) throw new Error("Choose a fitting episode.");
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":fitting:" + episodeId}))`;
  const record = await fittingRecordTx(tx, ctx, d.patientId),
    episode = record.episodes.find((e) => e.id === episodeId);
  if (d.kind !== "OPEN" && (!episode || episode.version !== d.version))
    throw new Error("Fitting changed. Reload and review; your entered values remain here.");
  if (
    episode?.state === "ENTERED_IN_ERROR" ||
    (episode && d.kind !== "STATUS" && d.kind !== "VOID_RECORD" && episode.state !== "OPEN")
  )
    throw new Error("Reopen the fitting before recording more clinical work.");
  await tx.$queryRaw`SELECT id FROM "Encounter" WHERE id=${d.encounterId} AND "practiceId"=${ctx.practiceId} AND "patientId"=${d.patientId} FOR SHARE`;
  const encounter = await tx.encounter.findFirst({
    where: { id: d.encounterId, practiceId: ctx.practiceId, patientId: d.patientId },
    select: { id: true, version: true, status: true, createdAt: true, clinicalOn: true },
  });
  if (!encounter || encounter.version !== d.encounterVersion)
    throw new Error("Linked encounter changed or is unavailable. Reload and review the visit.");
  let payload: Record<string, unknown> = {};
  const trial = "trialId" in d ? episode?.trials.find((t) => t.id === d.trialId) : undefined;
  if (d.kind === "OPEN") payload = { title: d.title };
  if (d.kind === "TRIAL") {
    if (
      (d.trialId && (!trial || trial.version !== d.trialVersion)) ||
      (!d.trialId && d.trialVersion !== 0)
    )
      throw new Error("Trial changed. Review its latest version.");
    if (trial && trial.fields.eye !== d.fields.eye)
      throw new Error(
        "A trial revision must preserve eye identity. Discontinue it and add a trial for the other eye.",
      );
    payload = {
      trialId: trial?.id ?? randomUUID(),
      trialVersion: (trial?.version ?? 0) + 1,
      fields: d.fields,
    };
  }
  const today = todayKey(ctx.timezone);
  if (d.kind === "DISPENSE" || d.kind === "FOLLOW_UP") {
    if (!trial || trial.version !== d.trialVersion || trial.fields.state !== "ACTIVE")
      throw new Error("Review the current active trial version.");
    payload = { trialId: trial.id, trialVersion: trial.version };
    if (d.kind === "DISPENSE") {
      if (d.dispensedOn > today) throw new Error("A trial handoff cannot be dated in the future.");
      payload = {
        ...payload,
        dispensedOn: d.dispensedOn,
        quantity: d.quantity,
        instructions: d.instructions,
      };
    } else {
      if (d.seenOn > today || (d.nextFollowUpOn && d.nextFollowUpOn < d.seenOn))
        throw new Error("Review the follow-up dates.");
      payload = {
        ...payload,
        seenOn: d.seenOn,
        comfort: d.comfort,
        vision: d.vision,
        fit: d.fit,
        assessment: d.assessment,
        overRefraction: d.overRefraction,
        outcome: d.outcome,
        nextFollowUpOn: d.nextFollowUpOn,
      };
    }
  }
  if (d.kind === "STATUS") {
    if (d.state === episode?.state) throw new Error("Choose a different fitting state.");
    payload = { state: d.state };
  }
  if (d.kind === "VOID_RECORD") {
    const target = episode?.events.find((e) => e.id === d.eventId);
    if (
      !target ||
      !["DISPENSE", "FOLLOW_UP"].includes(target.kind) ||
      episode?.voided.includes(target.id)
    )
      throw new Error("Choose an unvoided trial handoff or follow-up record.");
    payload = { eventId: target.id };
  }
  if (record.episodes.reduce((count, e) => count + e.events.length, 0) >= limit)
    throw new Error("Fitting history reached the complete-record limit; no change was saved.");
  const id = d.kind === "OPEN" ? episodeId : randomUUID();
  await tx.contactLensEvent.create({
    data: {
      id,
      practiceId: ctx.practiceId,
      patientId: d.patientId,
      episodeId,
      version: d.version + 1,
      kind: d.kind,
      encounterId: encounter.id,
      encounterSnapshot: {
        ...encounter,
        createdAt: encounter.createdAt.toISOString(),
        clinicalOn: encounter.clinicalOn?.toISOString() ?? null,
      },
      payload: payload as Prisma.InputJsonObject,
      reason: d.reason,
      actorId: ctx.userId,
      actorName: ctx.name,
      operationKey: d.operationKey,
      fingerprint: payloadFingerprint,
    },
  });
  await audit(tx, ctx, "CONTACT_LENS_FITTING_CHANGED", "Patient", d.patientId, {
    episodeId,
    eventId: id,
    kind: d.kind,
    version: d.version + 1,
    reason: d.reason,
    encounterId: encounter.id,
  });
  return { episodeId, eventId: id };
}
