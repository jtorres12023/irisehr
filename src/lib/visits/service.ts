import { revisionTimeEvidenceTx } from "../timestamp-evidence";
import { prescriptionStates } from "../prescriptions/lifecycle";
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { authorize, audit, can, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { assertWorkStaff } from "../work/access";
import { localInstant } from "../scheduling/calendar";
import { validateBooking } from "../scheduling/booking";
import {
  appointmentActor,
  appointmentSnapshot,
  lockAppointmentPatient,
} from "../scheduling/revision";
import { appointmentChange, closureInput, closureItems, blankClosure } from "./contract";
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
export async function appointmentWorkspace(ctx: Context, id: string, page = 1) {
  await authorize(ctx, "readSchedule");
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await assertWorkStaff(tx, ctx);
      const a = await tx.appointment.findFirst({
        where: { practiceId: ctx.practiceId, id },
        include: {
          patient: { select: { id: true, firstName: true, lastName: true, mrn: true } },
          encounter: { select: { id: true } },
        },
      });
      if (!a) throw new Error("Appointment not found.");
      const provider = await tx.membership.findFirst({
          where: { practiceId: ctx.practiceId, userId: a.providerId },
          select: { user: { select: { name: true } } },
        }),
        location = await tx.location.findFirst({
          where: { id: a.locationId, practiceId: ctx.practiceId },
          select: { name: true },
        });
      const revisions = await tx.appointmentRevision.findMany({
        where: { practiceId: ctx.practiceId, appointmentId: id },
        orderBy: { version: "desc" },
        skip: (page - 1) * 20,
        take: 20,
      });
      const providerRows = await tx.membership.findMany({
          where: { practiceId: ctx.practiceId },
          select: { user: { select: { id: true, name: true } } },
        }),
        locationRows = await tx.location.findMany({
          where: { practiceId: ctx.practiceId },
          select: { id: true, name: true },
        });
      const describe = (value: unknown) => {
        if (!value) return value;
        const r = appointmentSnapshot(value)!;
        return {
          ...r,
          providerName:
            providerRows.find((p) => p.user.id === r.providerId)?.user.name ||
            "Former or unavailable provider",
          locationName:
            locationRows.find((l) => l.id === r.locationId)?.name ||
            "Former or unavailable location",
        };
      };
      const eventTimes = await revisionTimeEvidenceTx(tx, ctx.practiceId, revisions);
      await audit(tx, ctx, "APPOINTMENT_HISTORY_VIEWED", "Appointment", id);
      return {
        appointment: {
          id: a.id,
          version: a.version,
          patient: a.patient,
          patientId: a.patientId,
          providerId: a.providerId,
          providerName: provider?.user.name || "Unavailable provider",
          locationId: a.locationId,
          locationName: location?.name || "Unavailable location",
          startsAt: a.startsAt.toISOString(),
          endsAt: a.endsAt.toISOString(),
          reason: a.reason,
          status: a.status,
          confirmedAt: a.confirmedAt?.toISOString() || null,
          encounterId: a.encounter?.id || null,
        },
        timezone: ctx.timezone,
        canManage: can(ctx, "schedule"),
        clinical: can(ctx, "readChart"),
        revisions: revisions.map((r) => ({
          ...r,
          before: describe(r.before),
          after: describe(r.after),
          createdAt: r.createdAt.toISOString(),
          eventTime: eventTimes[r.id],
        })),
        revisionCount: await tx.appointmentRevision.count({
          where: { practiceId: ctx.practiceId, appointmentId: id },
        }),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export type AppointmentWorkspace = Awaited<ReturnType<typeof appointmentWorkspace>>;
export async function changeAppointment(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => changeAppointmentTx(tx, ctx, input));
}
export async function changeAppointmentTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "schedule");
  const d = appointmentChange.parse(input),
    fingerprint = hash(d);
  await assertWorkStaff(tx, ctx);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":schedule"}))`;
  const prior = await tx.appointmentRevision.findUnique({
    where: {
      practiceId_operationKey: { practiceId: ctx.practiceId, operationKey: d.operationKey },
    },
  });
  if (prior) {
    if (prior.fingerprint !== fingerprint)
      throw new Error("This request key was used for different details.");
    return { id: prior.appointmentId };
  }
  await lockAppointmentPatient(tx, ctx, d.appointmentId);
  const a = await tx.appointment.findFirst({
    where: { id: d.appointmentId, practiceId: ctx.practiceId },
    include: { encounter: { select: { id: true } } },
  });
  if (!a) throw new Error("Appointment not found.");
  if (a.version !== d.version)
    throw new Error("Appointment changed. Reload before retrying; your edits are retained.");
  if (a.encounter)
    throw new Error(
      "This visit has an encounter. Preserve its attendance and use visit checkout; book a separate appointment if needed.",
    );
  await appointmentActor(tx, ctx, d.operation, d.reason, d.operationKey, fingerprint);
  if (d.operation === "RESCHEDULE") {
    if (!["SCHEDULED", "NO_SHOW", "CANCELLED"].includes(a.status))
      throw new Error("Only unstarted scheduled, missed or cancelled visits can be rescheduled.");
    const startsAt = localInstant(d.localStartsAt, ctx.timezone);
    const valid = await validateBooking(
      tx,
      ctx,
      {
        patientId: a.patientId,
        providerId: d.providerId,
        locationId: d.locationId,
        startsAt: startsAt.toISOString(),
        duration: d.duration,
        requireAvailability: true,
      },
      a.id,
    );
    if (
      +valid.startsAt === +a.startsAt &&
      +valid.endsAt === +a.endsAt &&
      a.providerId === d.providerId &&
      a.locationId === d.locationId &&
      a.status === "SCHEDULED" &&
      a.reason === d.visitReason
    )
      throw new Error("Choose a changed appointment time, provider, location or visit reason.");
    await tx.appointment.update({
      where: { id: a.id },
      data: {
        startsAt: valid.startsAt,
        endsAt: valid.endsAt,
        providerId: d.providerId,
        locationId: d.locationId,
        reason: d.visitReason,
        status: "SCHEDULED",
        confirmedAt: null,
      },
    });
  } else if (d.operation === "NO_SHOW") {
    if (a.status !== "SCHEDULED" || a.startsAt > new Date())
      throw new Error(
        "A no-show requires a scheduled, unstarted appointment at or after its start time.",
      );
    await tx.appointment.update({
      where: { id: a.id },
      data: { status: "NO_SHOW", confirmedAt: null },
    });
  } else {
    if (a.status !== "NO_SHOW")
      throw new Error("Only a no-show can be corrected with this action.");
    if (
      await tx.appointment.findFirst({
        where: {
          practiceId: ctx.practiceId,
          id: { not: a.id },
          status: { notIn: ["CANCELLED", "NO_SHOW"] },
          startsAt: { lt: a.endsAt },
          endsAt: { gt: a.startsAt },
          OR: [{ patientId: a.patientId }, { providerId: a.providerId }],
        },
      })
    )
      throw new Error(
        "This time now overlaps another booking. Review the schedule before restoring it.",
      );
    await tx.appointment.update({
      where: { id: a.id },
      data: { status: "SCHEDULED", confirmedAt: null },
    });
  }
  await tx.appointmentNotice.updateMany({
    where: { practiceId: ctx.practiceId, appointmentId: a.id, status: "NOT_CONFIGURED" },
    data: { status: "SUPPRESSED" },
  });
  await audit(tx, ctx, `APPOINTMENT_${d.operation}`, "Appointment", a.id, {
    version: a.version + 1,
  });
  return { id: a.id };
}
async function closureSource(tx: Tx, ctx: Context, id: string) {
  const e = await tx.encounter.findFirst({
    where: { id, practiceId: ctx.practiceId },
    select: {
      id: true,
      patientId: true,
      providerId: true,
      version: true,
      status: true,
      appointmentId: true,
      patient: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          mrn: true,
          demographicsVersion: true,
          billingVersion: true,
        },
      },
      appointment: { select: { id: true, status: true } },
    },
  });
  if (!e) throw new Error("Encounter not found.");
  const tasks = await tx.workTask.findMany({
    where: { practiceId: ctx.practiceId, encounterId: id, status: { in: ["OPEN", "IN_PROGRESS"] } },
    select: { id: true, version: true, visibility: true },
  });
  const pendingRelease = await tx.prescription.findMany({
    where: { practiceId: ctx.practiceId, patientId: e.patientId, release: { is: null } },
    select: { id: true, expiresAt: true },
  });
  const states = await prescriptionStates(tx, ctx, pendingRelease);
  const unreleased = pendingRelease.filter((rx) => states[rx.id] === "CURRENT");
  const summary = {
    unsignedChart: e.status !== "SIGNED",
    openClinicalTasks: tasks.filter((t) => t.visibility === "CLINICAL").length,
    openOperationalTasks: tasks.filter((t) => t.visibility === "OPERATIONS").length,
    unreleasedPrescriptions: unreleased.length,
  };
  const fingerprint = hash({
    encounterId: e.id,
    version: e.version,
    demographicsVersion: e.patient.demographicsVersion,
    billingVersion: e.patient.billingVersion,
    tasks: tasks
      .map((t) => ({ id: t.id, version: t.version }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    unreleased: unreleased.map((r) => r.id).sort(),
  });
  return { e, summary, fingerprint };
}
export async function closureWorkspace(ctx: Context, id: string, page = 1) {
  await authorize(ctx, "patients");
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await assertWorkStaff(tx, ctx);
      const source = await closureSource(tx, ctx, id);
      const row = await tx.visitClosure.findUnique({
        where: { practiceId_encounterId: { practiceId: ctx.practiceId, encounterId: id } },
      });
      const events = row
        ? await tx.closureEvent.findMany({
            where: { practiceId: ctx.practiceId, closureId: row.id },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            skip: (page - 1) * 20,
            take: 20,
          })
        : [];
      await audit(tx, ctx, "VISIT_CLOSURE_VIEWED", "Patient", source.e.patientId, {
        encounterId: id,
      });
      return {
        encounterId: id,
        patient: {
          id: source.e.patient.id,
          firstName: source.e.patient.firstName,
          lastName: source.e.patient.lastName,
          mrn: source.e.patient.mrn,
        },
        appointment: source.e.appointment,
        summary: source.summary,
        sourceFingerprint: source.fingerprint,
        changed: Boolean(row && row.sourceFingerprint !== source.fingerprint),
        items: row ? closureItems.parse(row.items) : blankClosure(),
        row: row
          ? {
              state: row.state,
              version: row.version,
              closedAt: row.closedAt?.toISOString() || null,
              closedByName: row.closedByName,
              actorName: row.actorName,
            }
          : null,
        events: events.map((ev) => ({ ...ev, createdAt: ev.createdAt.toISOString() })),
        eventCount: row
          ? await tx.closureEvent.count({
              where: { practiceId: ctx.practiceId, closureId: row.id },
            })
          : 0,
        canManage: can(ctx, "schedule"),
        clinical: can(ctx, "readChart"),
        timezone: ctx.timezone,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export type ClosureWorkspace = Awaited<ReturnType<typeof closureWorkspace>>;
export async function changeClosure(ctx: Context, input: unknown) {
  await authorize(ctx, "schedule");
  const d = closureInput.parse(input),
    fingerprint = hash(d);
  return inPractice(ctx.practiceId, async (tx) => {
    await assertWorkStaff(tx, ctx);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":schedule"}))`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${d.encounterId}))`;
    const initial = await tx.encounter.findFirst({
      where: { id: d.encounterId, practiceId: ctx.practiceId },
      select: { patientId: true },
    });
    if (!initial) throw new Error("Encounter not found.");
    await tx.$queryRaw`SELECT id FROM "Patient" WHERE id=${initial.patientId} AND "practiceId"=${ctx.practiceId} FOR NO KEY UPDATE`;
    await tx.$queryRaw`SELECT id FROM "Encounter" WHERE id=${d.encounterId} AND "practiceId"=${ctx.practiceId} FOR UPDATE`;
    const prior = await tx.closureEvent.findUnique({
      where: {
        practiceId_operationKey: { practiceId: ctx.practiceId, operationKey: d.operationKey },
      },
    });
    if (prior) {
      if (prior.fingerprint !== fingerprint)
        throw new Error("This request key was used for different details.");
      return { encounterId: d.encounterId };
    }
    const source = await closureSource(tx, ctx, d.encounterId),
      old = await tx.visitClosure.findUnique({
        where: {
          practiceId_encounterId: { practiceId: ctx.practiceId, encounterId: d.encounterId },
        },
      });
    if ((old?.version || 0) !== d.version)
      throw new Error("Checkout changed. Reload before saving; your edits are retained.");
    if (source.fingerprint !== d.sourceFingerprint)
      throw new Error(
        "Chart, patient, billing, prescriptions or tasks changed. Reload and review checkout.",
      );
    if (old?.state === "CLOSED" && d.operation !== "REOPEN")
      throw new Error("Reopen checkout before editing a closed checklist.");
    if (d.operation === "REOPEN" && old?.state !== "CLOSED")
      throw new Error("Only closed checkout can be reopened.");
    if (d.operation === "CLOSE") {
      if (!d.reviewed)
        throw new Error("Confirm review of checkout and the outstanding work summary.");
      if (
        (Object.values(d.items).some((i) => i.status === "PENDING") ||
          source.summary.unsignedChart ||
          source.summary.openClinicalTasks ||
          source.summary.openOperationalTasks ||
          source.summary.unreleasedPrescriptions) &&
        !d.unresolvedAcknowledged
      )
        throw new Error(
          "Acknowledge the unfinished checklist, documentation, tasks and prescription handoffs before closing checkout.",
        );
      if (source.e.appointment) {
        if (!["IN_PROGRESS", "COMPLETED", "CHECKED_IN"].includes(source.e.appointment.status))
          throw new Error(
            "This appointment is not an active or completed visit. Review attendance first.",
          );
        if (source.e.appointment.status !== "COMPLETED") {
          await appointmentActor(tx, ctx, "CHECKOUT_COMPLETED", d.reason);
          await tx.appointment.update({
            where: { id: source.e.appointment.id },
            data: { status: "COMPLETED" },
          });
        }
      }
    }
    const values = {
      state: d.operation === "CLOSE" ? "CLOSED" : "OPEN",
      items: json(d.operation === "REOPEN" && old ? old.items : d.items),
      sourceFingerprint: source.fingerprint,
      closedAt: d.operation === "CLOSE" ? new Date() : null,
      closedByName: d.operation === "CLOSE" ? ctx.name : null,
      actorId: ctx.userId,
      actorName: ctx.name,
    };
    const row = old
      ? await tx.visitClosure.update({
          where: { id: old.id },
          data: { ...values, version: { increment: 1 } },
        })
      : await tx.visitClosure.create({
          data: {
            practiceId: ctx.practiceId,
            patientId: source.e.patientId,
            encounterId: d.encounterId,
            ...values,
          },
        });
    await tx.closureEvent.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: source.e.patientId,
        closureId: row.id,
        operationKey: d.operationKey,
        fingerprint,
        kind: d.operation,
        snapshot: json({
          before: old,
          after: row,
          summary: source.summary,
          reviewed: d.reviewed,
          unresolvedAcknowledged: d.unresolvedAcknowledged,
        }),
        reason: d.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
      },
    });
    await audit(tx, ctx, `VISIT_CLOSURE_${d.operation}`, "Patient", source.e.patientId, {
      encounterId: d.encounterId,
      version: row.version,
    });
    return { encounterId: d.encounterId };
  });
}
