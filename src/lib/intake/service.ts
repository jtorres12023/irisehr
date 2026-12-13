import { Prisma, type PatientIntakeSubmission, type PatientIntakeReview } from "@prisma/client";
import { audit, authorize, can, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { patientLock } from "../billing/service";
import { assertWorkStaff } from "../work/access";
import { inPortal, inPortalTx, adult, portalEvent, type PortalContext } from "../portal/auth";
import { portalMutation, portalMutationTx, hash } from "../portal/service";
import { todayKey } from "../format";
import { detailsFromPatient } from "../patient-details";
import { readPatientHistory, type HistoryKey } from "../patient-history";
import { updateHistoryTx, updatePatientDetailsTx } from "../services";
import {
  submissionInput,
  reviewInput,
  formSnapshot,
  intakeFilters,
  validatedAfter,
  intakeFields,
} from "./contract";
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
export type AppointmentEvidence = {
  id: string;
  version: number;
  status: string;
  startsAt: string;
  endsAt: string;
  provider: string;
  location: string;
};
export async function intakePortalScope(tx: Tx, ctx: PortalContext) {
  await tx.$executeRaw`SELECT set_config('app.intake_access',${ctx.accessId},true)`;
  await tx.$executeRaw`SELECT set_config('app.intake_session',${ctx.sessionId},true)`;
  const r = await tx.$queryRaw<
    { allowed: boolean }[]
  >`SELECT intake_portal_allowed(${ctx.practiceId},${ctx.patientId}) AS allowed`;
  if (!r[0]?.allowed) throw new Error("Intake requires current verified adult self portal access.");
}
export async function intakeStaffAccess(tx: Tx, ctx: Context, kind = "CONTACT") {
  await authorize(ctx, kind === "HISTORY" ? "readChart" : "patients");
  await assertWorkStaff(tx, ctx);
  const portal = await tx.$queryRaw<
    { value: string | null }[]
  >`SELECT current_setting('app.portal_patient_id',true) AS value`;
  if (portal[0]?.value)
    throw new Error("Portal sessions cannot perform staff intake reconciliation.");
  await tx.$executeRaw`SELECT set_config('app.intake_actor',${ctx.userId},true)`;
}
export function intakeStatus(
  s: Pick<PatientIntakeSubmission, "id" | "data">,
  reviews: Pick<PatientIntakeReview, "field" | "decision">[],
  superseded: boolean,
) {
  const fields = Object.keys(intakeFields).filter((f) => Object.hasOwn(s.data as object, f)),
    done = fields.filter((field) =>
      reviews.some((r) => r.field === field && ["ACCEPT", "KEEP", "REJECT"].includes(r.decision)),
    );
  return {
    status: superseded ? "SUPERSEDED" : done.length === fields.length ? "COMPLETE" : "PENDING",
    fields,
    done,
    pending: fields.filter((f) => !done.includes(f)),
  };
}
async function appointments(tx: Tx, ctx: PortalContext) {
  const rows = await tx.$queryRaw<
    { data: AppointmentEvidence }[]
  >`SELECT intake_portal_appointments(${ctx.practiceId},${ctx.patientId}) AS data`;
  if (rows.length > 100)
    throw new Error("Upcoming visit selection exceeds the complete 100-visit limit.");
  return rows.map((r) => r.data);
}
export async function submitIntake(ctx: PortalContext, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => submitIntakeTx(tx, ctx, input));
}
export async function submitIntakeTx(tx: Tx, ctx: PortalContext, input: unknown) {
  const d = submissionInput.parse(input);
  return portalMutationTx(tx, ctx, "INTAKE_SUBMIT", d, async (tx, p) => {
    await intakePortalScope(tx, ctx);
    if (!adult(p.dateOfBirth, todayKey(ctx.timezone))) throw new Error("Adult self access only.");
    const apt = d.appointmentId
      ? (await appointments(tx, ctx)).find((a) => a.id === d.appointmentId)
      : null;
    if (
      (d.appointmentId && (!apt || apt.version !== d.appointmentVersion)) ||
      (!d.appointmentId && d.appointmentVersion !== 0)
    )
      throw new Error(
        "Visit changed or does not belong to your account. Reload and select a current visit.",
      );
    if (d.supersedesId) {
      const parent = await tx.patientIntakeSubmission.findFirst({
          where: {
            practiceId: ctx.practiceId,
            patientId: p.id,
            accessId: ctx.accessId,
            id: d.supersedesId,
            kind: d.kind,
          },
        }),
        child = await tx.patientIntakeSubmission.findFirst({
          where: { practiceId: ctx.practiceId, supersedesId: d.supersedesId },
        });
      if (!parent || child || (parent.appointmentId ?? "") !== d.appointmentId)
        throw new Error(
          "Choose the latest submission for the same form and visit when correcting it.",
        );
    }
    const where = { practiceId: ctx.practiceId, patientId: p.id };
    if ((await tx.patientIntakeSubmission.count({ where })) >= 1000)
      throw new Error("Intake complete-history limit reached. Contact the practice.");
    const row = await tx.patientIntakeSubmission.create({
      data: {
        ...where,
        accessId: ctx.accessId,
        accessVersion: ctx.accessVersion,
        kind: d.kind,
        appointmentId: apt?.id,
        appointmentSnapshot: apt ? json(apt) : Prisma.DbNull,
        supersedesId: d.supersedesId || null,
        formSnapshot: json(formSnapshot(d.kind)),
        data: json(d.data),
        selfAttested: d.selfAttested,
        actorName: ctx.name,
        operationKey: d.operationKey,
        fingerprint: hash(d),
      },
    });
    await portalEvent(
      tx,
      where,
      "INTAKE_SUBMITTED",
      { submissionId: row.id, kind: row.kind },
      `portal:${ctx.accessId}`,
      ctx.name,
    );
    return { id: row.id };
  });
}
export async function portalIntakeWorkspace(ctx: PortalContext) {
  return inPortal(ctx, async (tx, p) => {
    await intakePortalScope(tx, ctx);
    const rows = await tx.patientIntakeSubmission.findMany({
        where: { practiceId: ctx.practiceId, patientId: p.id, accessId: ctx.accessId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 1001,
        select: {
          id: true,
          kind: true,
          data: true,
          formSnapshot: true,
          supersedesId: true,
          appointmentId: true,
          appointmentSnapshot: true,
          createdAt: true,
        },
      }),
      reviews = await tx.$queryRaw<
        { submissionId: string; field: string; decision: string; createdAt: Date }[]
      >`SELECT * FROM intake_portal_review_status(${ctx.practiceId},${p.id})`;
    if (rows.length > 1000 || reviews.length > 10000)
      throw new Error("Intake history exceeds the complete display limit.");
    await portalEvent(
      tx,
      { practiceId: ctx.practiceId, patientId: p.id },
      "INTAKE_VIEWED",
      {},
      `portal:${ctx.accessId}`,
      ctx.name,
    );
    return {
      name: ctx.name,
      phone: p.phone,
      email: p.email,
      appointments: await appointments(tx, ctx),
      submissions: rows.map((s) => ({
        ...s,
        ...intakeStatus(
          s,
          reviews.filter((r) => r.submissionId === s.id),
          rows.some((c) => c.supersedesId === s.id),
        ),
        reviews: reviews
          .filter((r) => r.submissionId === s.id)
          .map((r) => ({
            field: r.field,
            status: r.decision === "DEFER" ? "PENDING" : "REVIEWED",
            at: r.createdAt,
          })),
      })),
    };
  });
}
export type PortalIntakeWorkspace = Awaited<ReturnType<typeof portalIntakeWorkspace>>;
export async function intakeSource(tx: Tx, ctx: Context, patientId: string, id: string) {
  const s = await tx.patientIntakeSubmission.findFirst({
    where: {
      practiceId: ctx.practiceId,
      patientId,
      id,
      ...(!can(ctx, "readChart") ? { kind: "CONTACT" } : {}),
    },
  });
  if (!s) throw new Error("Intake submission unavailable for this patient and role.");
  await intakeStaffAccess(tx, ctx, s.kind);
  const patient = await tx.patient.findFirstOrThrow({
      where: { practiceId: ctx.practiceId, id: patientId },
    }),
    reviews = await tx.patientIntakeReview.findMany({
      where: { practiceId: ctx.practiceId, submissionId: id },
      orderBy: { version: "asc" },
      take: 1001,
    }),
    child = await tx.patientIntakeSubmission.findFirst({
      where: { practiceId: ctx.practiceId, supersedesId: id },
      select: { id: true },
    });
  if (reviews.length > 1000) throw new Error("Intake review history exceeds the complete limit.");
  const appointment = s.appointmentId
      ? ((
          await tx.$queryRaw<
            { data: AppointmentEvidence | null }[]
          >`SELECT intake_appointment_evidence(${ctx.practiceId},${patientId},${s.appointmentId}) AS data`
        )[0]?.data ?? null)
      : null,
    details = detailsFromPatient(patient),
    history = s.kind === "HISTORY" ? readPatientHistory(patient).sections : null,
    status = intakeStatus(s, reviews, !!child),
    data = {
      submission: s,
      reviews,
      child,
      appointment,
      details,
      history,
      demographicsVersion: patient.demographicsVersion,
      historyVersion: s.kind === "HISTORY" ? patient.historyVersion : null,
    };
  return {
    ...data,
    ...status,
    version: reviews.at(-1)?.version ?? 0,
    basisFingerprint: hash(data),
  };
}
export async function reviewIntake(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => reviewIntakeTx(tx, ctx, input));
}
export async function reviewIntakeTx(tx: Tx, ctx: Context, input: unknown) {
  const d = reviewInput.parse(input),
    fp = hash(d);
  return (async () => {
    await intakeStaffAccess(tx, ctx);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":intake-review:" + ctx.userId + ":" + d.operationKey}))`;
    const old = await tx.patientIntakeReview.findUnique({
      where: {
        practiceId_actorId_operationKey: {
          practiceId: ctx.practiceId,
          actorId: ctx.userId,
          operationKey: d.operationKey,
        },
      },
    });
    if (old) {
      if (old.fingerprint !== fp)
        throw new Error("Retry key was used for different reconciliation details.");
      return { id: old.submissionId };
    }
    // Match the existing demographics editor's lock order before taking the patient row.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":patients"}))`;
    await patientLock(tx, ctx, d.patientId);
    const s = await intakeSource(tx, ctx, d.patientId, d.submissionId);
    if (d.version !== s.version || d.basisFingerprint !== s.basisFingerprint)
      throw new Error(
        "Intake, visit or chart evidence changed. Reload and review; your edits are kept.",
      );
    if (s.status === "SUPERSEDED" || !s.pending.includes(d.field))
      throw new Error("Review the latest submission and an unresolved field.");
    const proposed = (s.submission.data as Record<string, unknown>)[d.field],
      contact = s.submission.kind === "CONTACT",
      before = contact
        ? s.details[d.field as "phone" | "email"]
        : d.field === "visitReason"
          ? null
          : s.history![d.field as HistoryKey],
      current = contact
        ? { version: s.demographicsVersion, before, details: s.details }
        : { version: s.historyVersion, before };
    let after: unknown = before,
      historyRevisionId: string | undefined,
      detailsRevisionId: string | undefined;
    if (d.decision === "ACCEPT") {
      after = validatedAfter(d.field, d.after);
      if (hash(after) === hash(before))
        throw new Error("No chart value changes. Choose Reviewed / keep current instead.");
      if (contact) {
        if (!d.identityVerified)
          throw new Error(
            "Verify the patient and new contact value explicitly before accepting it.",
          );
        const r = await updatePatientDetailsTx(tx, ctx, d.patientId, s.demographicsVersion, {
          ...s.details,
          [d.field]: after,
        });
        const rev = await tx.patientDetailsRevision.findUniqueOrThrow({
          where: {
            practiceId_patientId_version: {
              practiceId: ctx.practiceId,
              patientId: d.patientId,
              version: r.version,
            },
          },
        });
        detailsRevisionId = rev.id;
      } else {
        const version = await updateHistoryTx(
          tx,
          ctx,
          d.patientId,
          s.historyVersion!,
          d.field,
          after,
        );
        historyRevisionId = (
          await tx.patientHistoryRevision.findUniqueOrThrow({
            where: {
              practiceId_patientId_version: {
                practiceId: ctx.practiceId,
                patientId: d.patientId,
                version,
              },
            },
          })
        ).id;
      }
    }
    const row = await tx.patientIntakeReview.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: d.patientId,
        submissionId: s.submission.id,
        version: s.version + 1,
        field: d.field,
        decision: d.decision,
        current: json(current),
        proposed: json(proposed),
        after: after === null ? Prisma.JsonNull : json(after),
        historyRevisionId,
        detailsRevisionId,
        identityVerified: contact && d.decision === "ACCEPT" && d.identityVerified,
        note: d.note,
        actorId: ctx.userId,
        actorName: ctx.name,
        operationKey: d.operationKey,
        fingerprint: fp,
      },
    });
    await audit(tx, ctx, "PATIENT_INTAKE_RECONCILED", "Patient", d.patientId, {
      submissionId: s.submission.id,
      kind: s.submission.kind,
      field: d.field,
      decision: d.decision,
      reviewId: row.id,
    });
    return { id: s.submission.id };
  })();
}
export async function intakeWorkspace(ctx: Context, patientId: string, id?: string) {
  return inPractice(ctx.practiceId, async (tx) => {
    await intakeStaffAccess(tx, ctx);
    await patientLock(tx, ctx, patientId);
    const patient = await tx.patient.findFirstOrThrow({
        where: { practiceId: ctx.practiceId, id: patientId },
        select: { id: true, firstName: true, lastName: true, mrn: true, dateOfBirth: true },
      }),
      rows = await tx.patientIntakeSubmission.findMany({
        where: {
          practiceId: ctx.practiceId,
          patientId,
          ...(!can(ctx, "readChart") ? { kind: "CONTACT" } : {}),
        },
        select: { id: true, kind: true, createdAt: true, supersedesId: true },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 1001,
      });
    if (rows.length > 1000) throw new Error("Patient intake history exceeds the complete limit.");
    const selected = id ? await intakeSource(tx, ctx, patientId, id) : null;
    await audit(tx, ctx, "PATIENT_INTAKE_VIEWED", "Patient", patientId);
    return {
      patient,
      rows,
      selected,
      canHistory: can(ctx, "readChart"),
      canPortal: can(ctx, "portalManage"),
    };
  });
}
export type IntakeWorkspace = Awaited<ReturnType<typeof intakeWorkspace>>;
export async function intakeInbox(ctx: Context, input: unknown) {
  const filters = intakeFilters.parse(input);
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await intakeStaffAccess(tx, ctx);
      const kind = !can(ctx, "readChart")
          ? "CONTACT"
          : filters.kind === "ALL"
            ? undefined
            : filters.kind,
        rows = await tx.patientIntakeSubmission.findMany({
          where: { practiceId: ctx.practiceId, ...(kind ? { kind } : {}) },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          take: 2001,
        });
      if (rows.length > 2000)
        throw new Error("Intake inbox exceeds the complete 2,000-submission limit.");
      const reviews = await tx.patientIntakeReview.findMany({
          where: { practiceId: ctx.practiceId, submissionId: { in: rows.map((r) => r.id) } },
          orderBy: { version: "asc" },
          take: 10001,
        }),
        patients = await tx.patient.findMany({
          where: { practiceId: ctx.practiceId, id: { in: rows.map((r) => r.patientId) } },
          select: { id: true, firstName: true, lastName: true, mrn: true },
        });
      if (reviews.length > 10000) throw new Error("Intake inbox exceeds complete review limits.");
      const result = rows
        .map((s) => ({
          id: s.id,
          kind: s.kind,
          createdAt: s.createdAt,
          patient: patients.find((p) => p.id === s.patientId)!,
          ...intakeStatus(
            s,
            reviews.filter((r) => r.submissionId === s.id),
            rows.some((c) => c.supersedesId === s.id),
          ),
        }))
        .filter((r) => {
          const q = filters.q.toLocaleLowerCase().split(/\s+/).filter(Boolean),
            hay =
              `${r.patient.firstName} ${r.patient.lastName} ${r.patient.mrn}`.toLocaleLowerCase();
          return (
            q.every((t) => hay.includes(t)) &&
            (filters.status === "ALL" || r.status === filters.status)
          );
        });
      await audit(tx, ctx, "PATIENT_INTAKE_INBOX_VIEWED", "Practice", ctx.practiceId);
      return {
        filters: { ...filters, kind: kind ?? "ALL" },
        canHistory: can(ctx, "readChart"),
        total: result.length,
        rows: result.slice((filters.page - 1) * 25, filters.page * 25),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export async function intakeRecordTx(tx: Tx, ctx: Context, patientId: string) {
  await intakeStaffAccess(tx, ctx, "HISTORY");
  const where = { practiceId: ctx.practiceId, patientId },
    submissions = await tx.patientIntakeSubmission.findMany({
      where,
      orderBy: { id: "asc" },
      take: 1001,
    }),
    reviews = await tx.patientIntakeReview.findMany({
      where,
      orderBy: [{ submissionId: "asc" }, { version: "asc" }],
      take: 10001,
    });
  if (submissions.length > 1000 || reviews.length > 10000)
    throw new Error("Intake record exceeds complete export limits.");
  return { schemaVersion: 1, submissions, reviews };
}
