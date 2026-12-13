import { randomUUID } from "node:crypto";
import { Prisma, type RecallRevision } from "@prisma/client";
import { formatInTimeZone } from "date-fns-tz";
import { authorize, audit, can, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { assertWorkStaff } from "../work/access";
import { patientLock } from "../billing/service";
import { fingerprint } from "../prescriptions/lifecycle";
import { createAppointmentTx } from "../services";
import { confirmAppointmentTx } from "../scheduling/service";
import { changeAppointmentTx } from "../visits/service";
import { localInstant, withinHours, demoHours, windowsSchema } from "../scheduling/calendar";
import { todayKey } from "../format";
import {
  entryInput,
  contactInput,
  bookInput,
  openingInput,
  preferenceInput,
  snapshotAppointment,
  type Preferences,
  type Opening,
} from "./contract";
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
export async function recallAccess(
  tx: Tx,
  ctx: Context,
  mode: "read" | "write" | "publish" = "read",
) {
  await authorize(
    ctx,
    mode === "publish" ? "sign" : mode === "write" ? "schedule" : "readSchedule",
  );
  await assertWorkStaff(tx, ctx);
  const [r] = await tx.$queryRaw<
    { portal: string | null }[]
  >`SELECT current_setting('app.portal_patient_id',true) AS portal`;
  if (r?.portal) throw new Error("Staff access is required.");
  await tx.$executeRaw`SELECT set_config('app.recall_actor',${ctx.userId},true)`;
}
async function lock(tx: Tx, ctx: Context, patientId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":schedule"}))`;
  return patientLock(tx, ctx, patientId);
}
export type PlanSource = {
  id: string;
  recordId: string;
  patientId: string;
  version: number;
  payload: { title: string; description: string; status: string; followUpOn: string };
  [key: string]: unknown;
};
async function plans(tx: Tx, ctx: Context, patientId: string) {
  if (!can(ctx, "readChart")) return [];
  const rows = await tx.$queryRaw<
    { data: PlanSource }[]
  >`SELECT recall_clinical_plans(${ctx.practiceId},${patientId}) AS data`;
  if (rows.length > 500) throw new Error("Clinical follow-up selection exceeds 500 current plans.");
  return rows.map((r) => ({ ...r.data, basisFingerprint: fingerprint(r.data) }));
}
async function sourceStatus(tx: Tx, ctx: Context, r: RecallRevision) {
  const [s] = await tx.$queryRaw<
    { status: string }[]
  >`SELECT recall_source_status(${ctx.practiceId},${r.patientId},${r.sourceId}) AS status`;
  return s?.status ?? "SOURCE_CHANGED";
}
async function record(tx: Tx, ctx: Context, patientId: string, id: string) {
  const row = await tx.recallRevision.findFirst({
    where: { practiceId: ctx.practiceId, patientId, recordId: id },
    orderBy: { version: "desc" },
  });
  if (!row) throw new Error("Recall or waitlist entry unavailable.");
  const contacts = await tx.recallContact.findMany({
    where: { practiceId: ctx.practiceId, patientId, recordId: id },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 1001,
  });
  if (contacts.length > 1000)
    throw new Error("Contact history exceeds the complete 1,000-attempt limit.");
  const status = await sourceStatus(tx, ctx, row),
    prefs = preferenceInput.parse(row.preferences),
    appointment = row.appointmentId
      ? await tx.appointment.findFirst({
          where: { practiceId: ctx.practiceId, patientId, id: row.appointmentId },
          select: {
            id: true,
            patientId: true,
            version: true,
            status: true,
            startsAt: true,
            endsAt: true,
            providerId: true,
            locationId: true,
          },
        })
      : null,
    target = prefs.targetAppointmentId
      ? await tx.appointment.findFirst({
          where: { practiceId: ctx.practiceId, patientId, id: prefs.targetAppointmentId },
          select: {
            id: true,
            patientId: true,
            version: true,
            status: true,
            startsAt: true,
            endsAt: true,
            providerId: true,
            locationId: true,
            encounter: { select: { id: true } },
          },
        })
      : null,
    day = todayKey(ctx.timezone);
  let effective = row.state;
  if (row.state !== "CLOSED" && status === "SOURCE_CHANGED") effective = "SOURCE_CHANGED";
  else if (
    row.state === "BOOKED" &&
    (!appointment || ["CANCELLED", "NO_SHOW"].includes(appointment.status))
  )
    effective = "BOOKING_LOST";
  else if (row.state === "BOOKED" && appointment) {
    const saved = row.appointmentSnapshot as ReturnType<typeof snapshotAppointment>;
    if (
      saved.startsAt !== appointment.startsAt.toISOString() ||
      saved.endsAt !== appointment.endsAt.toISOString() ||
      saved.providerId !== appointment.providerId ||
      saved.locationId !== appointment.locationId ||
      prefs.duration !== (+appointment.endsAt - +appointment.startsAt) / 60000 ||
      !matchesPreference(
        prefs,
        {
          providerId: appointment.providerId,
          locationId: appointment.locationId,
          localStartsAt: formatInTimeZone(appointment.startsAt, ctx.timezone, "yyyy-MM-dd'T'HH:mm"),
          minutes: (+appointment.endsAt - +appointment.startsAt) / 60000,
          cancellationId: "",
        },
        appointment.startsAt,
        appointment.endsAt,
        ctx.timezone,
      )
    )
      effective = "BOOKING_CHANGED";
  } else if (
    row.state === "ACTIVE" &&
    prefs.targetAppointmentId &&
    (!target || target.encounter || !["SCHEDULED", "CANCELLED", "NO_SHOW"].includes(target.status))
  )
    effective = "APPOINTMENT_REVIEW";
  else if (row.state === "ACTIVE" && prefs.throughOn < day) effective = "EXPIRED";
  const callback = contacts.at(-1)?.nextOn;
  return {
    row,
    preferences: prefs,
    contacts,
    sourceStatus: status,
    appointment,
    target,
    effective,
    overdue:
      row.state !== "CLOSED" &&
      row.state !== "BOOKED" &&
      !!row.dueOn &&
      row.dueOn.toISOString().slice(0, 10) < day,
    callbackDue: row.state === "ACTIVE" && !!callback && callback.toISOString().slice(0, 10) <= day,
    basisFingerprint: fingerprint({
      row,
      contacts,
      status,
      appointment: appointment ? snapshotAppointment(appointment) : null,
      target: target
        ? { ...snapshotAppointment(target), encounterId: target.encounter?.id ?? null }
        : null,
    }),
  };
}
async function replay(tx: Tx, ctx: Context, d: { operationKey: string }) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":recall-operation:" + ctx.userId + ":" + d.operationKey}))`;
  const where = { practiceId: ctx.practiceId, actorId: ctx.userId, operationKey: d.operationKey },
    old =
      (await tx.recallRevision.findFirst({ where })) ??
      (await tx.recallContact.findFirst({ where }));
  if (old && old.fingerprint !== fingerprint(d))
    throw new Error("This request key was used for different details.");
  return old;
}
async function validatePreferences(
  tx: Tx,
  ctx: Context,
  patientId: string,
  p: Preferences,
  dueOn: string,
) {
  if (dueOn && p.fromOn < dueOn)
    throw new Error("A recall opening cannot precede the clinician's follow-up date.");
  if (
    p.providerId &&
    !(await tx.membership.findFirst({
      where: {
        practiceId: ctx.practiceId,
        userId: p.providerId,
        active: true,
        user: { active: true },
        roles: { has: "OPTOMETRIST" },
      },
    }))
  )
    throw new Error("Choose an active provider in this practice.");
  if (
    p.locationId &&
    !(await tx.location.findFirst({ where: { practiceId: ctx.practiceId, id: p.locationId } }))
  )
    throw new Error("Choose a location in this practice.");
  if (p.targetAppointmentId) {
    const a = await tx.appointment.findFirst({
      where: { practiceId: ctx.practiceId, patientId, id: p.targetAppointmentId },
      include: { encounter: { select: { id: true } } },
    });
    if (!a || a.encounter || !["SCHEDULED", "NO_SHOW", "CANCELLED"].includes(a.status))
      throw new Error(
        "Choose an unstarted appointment belonging to this patient, or leave it blank for a new booking.",
      );
  }
}
export async function saveRecallEntry(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => saveRecallEntryTx(tx, ctx, input));
}
export async function saveRecallEntryTx(tx: Tx, ctx: Context, input: unknown) {
  const d = entryInput.parse(input);
  return (async () => {
    await recallAccess(
      tx,
      ctx,
      d.action === "REVIEW_SOURCE" || (d.action === "CREATE" && d.kind === "RECALL")
        ? "publish"
        : "write",
    );
    await lock(tx, ctx, d.patientId);
    const prior = await replay(tx, ctx, d);
    if (prior) return { id: prior.recordId };
    const old = d.recordId ? await record(tx, ctx, d.patientId, d.recordId) : null;
    if (
      d.action === "CREATE"
        ? !!old || d.version !== 0 || !!d.recordId
        : !old ||
          old.row.version !== d.version ||
          old.basisFingerprint !== d.basisFingerprint ||
          old.row.kind !== d.kind
    )
      throw new Error(
        "Recall entry changed. Refresh and review current evidence; your draft is retained.",
      );
    if (
      old &&
      ["UPDATE", "REVIEW_SOURCE"].includes(d.action) &&
      d.action === "UPDATE" &&
      old.row.state !== "ACTIVE"
    )
      throw new Error("Reopen this entry before editing preferences.");
    if (d.action === "REOPEN" && old?.row.state === "ACTIVE")
      throw new Error("This entry is already active.");
    let sourceId = old?.row.sourceId ?? null,
      dueOn = old?.row.dueOn?.toISOString().slice(0, 10) ?? "";
    const recordId = old?.row.recordId ?? randomUUID();
    if (d.kind === "RECALL" && ["CREATE", "REVIEW_SOURCE"].includes(d.action)) {
      const choices = await plans(tx, ctx, d.patientId),
        source = choices.find((p) => p.recordId === d.carePlanId);
      if (!source || source.basisFingerprint !== d.sourceFingerprint)
        throw new Error("Care plan changed. Review the current clinician follow-up source.");
      const duplicate = await tx.$queryRaw<
        { id: string }[]
      >`SELECT r.id FROM "RecallRevision" r JOIN "RecallClinicalSource" s ON s."practiceId"=r."practiceId" AND s.id=r."sourceId" WHERE r."practiceId"=${ctx.practiceId} AND r."patientId"=${d.patientId} AND r."recordId"<>${recordId} AND s."carePlanId"=${source.recordId} AND r.state<>'CLOSED' AND NOT EXISTS(SELECT FROM "RecallRevision" n WHERE n."practiceId"=r."practiceId" AND n."recordId"=r."recordId" AND n.version>r.version) LIMIT 1`;
      if (duplicate.length) throw new Error("An open recall already exists for this care plan.");
      const { basisFingerprint: _, ...snapshot } = source;
      const s = await tx.recallClinicalSource.create({
        data: {
          practiceId: ctx.practiceId,
          patientId: d.patientId,
          recordId,
          carePlanId: source.recordId,
          snapshot: json(snapshot),
          actorId: ctx.userId,
          actorName: ctx.name,
        },
      });
      sourceId = s.id;
      dueOn = source.payload.followUpOn;
    }
    if (
      d.kind === "WAITLIST" &&
      (d.action === "REVIEW_SOURCE" || d.carePlanId || d.sourceFingerprint)
    )
      throw new Error("Waitlists do not create or revise clinical recommendations.");
    if (old && old.row.version >= 1000) throw new Error("Selected entry revision limit reached.");
    if (d.action === "CREATE") {
      const [counts] = await tx.$queryRaw<
        { patient: number; practice: number }[]
      >`SELECT COUNT(DISTINCT "recordId") FILTER(WHERE "patientId"=${d.patientId})::integer AS patient,COUNT(DISTINCT "recordId")::integer AS practice FROM "RecallRevision" WHERE "practiceId"=${ctx.practiceId}`;
      if (counts.patient >= 500 || counts.practice >= 2000)
        throw new Error("Recall worklist capacity reached; no partial list will be created.");
    }
    const editing = ["CREATE", "UPDATE", "REVIEW_SOURCE"].includes(d.action),
      prefs = editing ? d.preferences : old!.preferences,
      label = editing ? d.label : old!.row.label;
    if (editing) await validatePreferences(tx, ctx, d.patientId, prefs, dueOn);
    if (
      (await tx.recallRevision.count({
        where: { practiceId: ctx.practiceId, patientId: d.patientId },
      })) >= 5000
    )
      throw new Error("Patient recall history limit reached.");
    const row = await tx.recallRevision.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: d.patientId,
        recordId,
        version: (old?.row.version ?? 0) + 1,
        kind: d.kind,
        state:
          d.action === "CLOSE"
            ? "CLOSED"
            : d.action === "REOPEN" || !old
              ? "ACTIVE"
              : old.row.state,
        sourceId,
        label,
        dueOn: dueOn ? new Date(dueOn + "T00:00:00Z") : null,
        preferences: json(prefs),
        appointmentId: old?.row.appointmentId ?? null,
        appointmentSnapshot: old?.row.appointmentSnapshot
          ? json(old.row.appointmentSnapshot)
          : Prisma.DbNull,
        action: d.action,
        reason: d.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
        operationKey: d.operationKey,
        fingerprint: fingerprint(d),
      },
    });
    await audit(tx, ctx, "RECALL_" + d.action, "Patient", d.patientId, {
      recordId,
      revisionId: row.id,
      kind: d.kind,
      reason: d.reason,
    });
    return { id: recordId };
  })();
}
export async function recordRecallContact(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => recordRecallContactTx(tx, ctx, input));
}
export async function recordRecallContactTx(tx: Tx, ctx: Context, input: unknown) {
  const d = contactInput.parse(input);
  return (async () => {
    await recallAccess(tx, ctx, "write");
    await lock(tx, ctx, d.patientId);
    const old = await replay(tx, ctx, d);
    if (old) return { id: old.recordId };
    const w = await record(tx, ctx, d.patientId, d.recordId);
    if (
      w.row.version !== d.version ||
      w.basisFingerprint !== d.basisFingerprint ||
      w.row.state !== "ACTIVE"
    )
      throw new Error("Recall entry or contact history changed. Refresh before recording contact.");
    if (w.contacts.length >= 1000) throw new Error("Contact history limit reached.");
    await tx.recallContact.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: d.patientId,
        recordId: d.recordId,
        entryVersion: d.version,
        channel: d.channel,
        outcome: d.outcome,
        note: d.reason,
        nextOn: d.nextOn ? new Date(d.nextOn + "T00:00:00Z") : null,
        actorId: ctx.userId,
        actorName: ctx.name,
        operationKey: d.operationKey,
        fingerprint: fingerprint(d),
      },
    });
    await audit(tx, ctx, "RECALL_CONTACT_RECORDED", "Patient", d.patientId, {
      recordId: d.recordId,
      outcome: d.outcome,
      reason: d.reason,
    });
    return { id: d.recordId };
  })();
}
async function latest(tx: Tx, ctx: Context, patientId?: string) {
  const rows = patientId
    ? await tx.$queryRaw<
        RecallRevision[]
      >`SELECT DISTINCT ON ("recordId") * FROM "RecallRevision" WHERE "practiceId"=${ctx.practiceId} AND "patientId"=${patientId} ORDER BY "recordId",version DESC LIMIT 501`
    : await tx.$queryRaw<
        RecallRevision[]
      >`SELECT DISTINCT ON ("recordId") * FROM "RecallRevision" WHERE "practiceId"=${ctx.practiceId} ORDER BY "recordId",version DESC LIMIT 2001`;
  if (rows.length > (patientId ? 500 : 2000))
    throw new Error("Recall worklist exceeds the complete capture limit.");
  return rows;
}
export async function recallWorkspace(ctx: Context, patientId: string, entryId?: string) {
  return inPractice(ctx.practiceId, async (tx) => {
    await recallAccess(tx, ctx);
    const patient = await tx.patient.findFirst({
      where: { practiceId: ctx.practiceId, id: patientId },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        mrn: true,
        dateOfBirth: true,
        phone: true,
        email: true,
      },
    });
    if (!patient) throw new Error("Patient not found.");
    const rows = await latest(tx, ctx, patientId),
      entries = [];
    for (const r of rows) entries.push(await record(tx, ctx, patientId, r.recordId));
    const selected = entryId ? entries.find((e) => e.row.recordId === entryId) : null;
    if (entryId && !selected) throw new Error("Recall or waitlist entry unavailable.");
    const history = selected
      ? await tx.recallRevision.findMany({
          where: { practiceId: ctx.practiceId, patientId, recordId: selected.row.recordId },
          orderBy: { version: "asc" },
          take: 1001,
        })
      : [];
    if (history.length > 1000) throw new Error("Selected entry history exceeds 1,000 revisions.");
    const appointments = await tx.appointment.findMany({
      where: {
        practiceId: ctx.practiceId,
        patientId,
        status: { in: ["SCHEDULED", "CANCELLED", "NO_SHOW"] },
        encounter: { is: null },
      },
      select: { id: true, startsAt: true, status: true },
      orderBy: { startsAt: "desc" },
      take: 101,
    });
    if (appointments.length > 100) throw new Error("Appointment choice limit reached.");
    await audit(tx, ctx, "RECALL_VIEWED", "Patient", patientId, { recordId: entryId ?? "" });
    return {
      patient,
      entries,
      selected,
      history,
      appointments,
      plans: await plans(tx, ctx, patientId),
      today: todayKey(ctx.timezone),
      timezone: ctx.timezone,
    };
  });
}
export async function recallInbox(
  ctx: Context,
  filters: { q?: string; kind?: string; status?: string } = {},
) {
  return inPractice(ctx.practiceId, async (tx) => {
    await recallAccess(tx, ctx);
    const rows = await latest(tx, ctx),
      all = [];
    for (const r of rows) {
      const w = await record(tx, ctx, r.patientId, r.recordId),
        patient = await tx.patient.findFirstOrThrow({
          where: { practiceId: ctx.practiceId, id: r.patientId },
          select: { firstName: true, lastName: true, mrn: true },
        });
      all.push({ ...w, patient });
    }
    const q = (typeof filters.q === "string" ? filters.q : "").trim().slice(0, 100).toLowerCase(),
      kind = ["RECALL", "WAITLIST"].includes(filters.kind ?? "") ? filters.kind! : "ALL",
      status = ["ALL", "ACTIVE", "BOOKED", "CLOSED", "ATTENTION"].includes(filters.status ?? "")
        ? filters.status!
        : "OPEN",
      filtered = all
        .filter(
          (w) =>
            (kind === "ALL" || w.row.kind === kind) &&
            (status === "ALL" ||
              (status === "OPEN"
                ? !["BOOKED", "CLOSED"].includes(w.effective)
                : status === "ATTENTION"
                  ? !["ACTIVE", "BOOKED", "CLOSED"].includes(w.effective)
                  : w.effective === status)) &&
            `${w.patient.firstName} ${w.patient.lastName} ${w.patient.mrn} ${w.row.label}`
              .toLowerCase()
              .includes(q),
        )
        .sort(
          (a, b) =>
            (a.row.dueOn?.toISOString() ?? a.preferences.fromOn).localeCompare(
              b.row.dueOn?.toISOString() ?? b.preferences.fromOn,
            ) || a.row.createdAt.getTime() - b.row.createdAt.getTime(),
        );
    return {
      rows: filtered,
      counts: {
        open: all.filter((w) => !["BOOKED", "CLOSED"].includes(w.effective)).length,
        overdue: all.filter((w) => w.overdue).length,
        attention: all.filter((w) => !["ACTIVE", "BOOKED", "CLOSED"].includes(w.effective)).length,
        callbackDue: all.filter((w) => w.callbackDue).length,
      },
      filters: { q, kind, status },
      timezone: ctx.timezone,
    };
  });
}
async function openingEvidence(tx: Tx, ctx: Context, o: Opening) {
  const start = localInstant(o.localStartsAt, ctx.timezone),
    end = new Date(+start + o.minutes * 60000);
  if (start <= new Date()) throw new Error("Choose a future opening.");
  const provider = await tx.membership.findFirst({
      where: {
        practiceId: ctx.practiceId,
        userId: o.providerId,
        active: true,
        user: { active: true },
        roles: { has: "OPTOMETRIST" },
      },
    }),
    location = await tx.location.findFirst({
      where: { practiceId: ctx.practiceId, id: o.locationId },
    });
  if (!provider || !location) throw new Error("Choose a valid provider and location.");
  const cancelled = o.cancellationId
    ? await tx.appointment.findFirst({
        where: { practiceId: ctx.practiceId, id: o.cancellationId, status: "CANCELLED" },
      })
    : null;
  if (
    o.cancellationId &&
    (!cancelled ||
      cancelled.providerId !== o.providerId ||
      cancelled.locationId !== o.locationId ||
      +cancelled.startsAt !== +start ||
      +cancelled.endsAt !== +end)
  )
    throw new Error("Cancellation opening changed. Review the current schedule.");
  return {
    start,
    end,
    fingerprint: fingerprint({
      opening: o,
      cancelled: cancelled ? snapshotAppointment(cancelled) : null,
    }),
  };
}
export function matchesPreference(
  p: Preferences,
  o: Opening,
  start: Date,
  end: Date,
  timezone: string,
) {
  const day = formatInTimeZone(start, timezone, "yyyy-MM-dd"),
    weekday = new Date(day + "T12:00:00Z").getUTCDay();
  return (
    day >= p.fromOn &&
    day <= p.throughOn &&
    p.weekdays.includes(weekday) &&
    formatInTimeZone(start, timezone, "HH:mm") >= p.start &&
    formatInTimeZone(end, timezone, "yyyy-MM-dd") === day &&
    formatInTimeZone(end, timezone, "HH:mm") <= p.end &&
    (!p.providerId || p.providerId === o.providerId) &&
    (!p.locationId || p.locationId === o.locationId) &&
    p.duration <= o.minutes
  );
}
export async function openingSuggestions(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => openingSuggestionsTx(tx, ctx, input));
}
export async function openingSuggestionsTx(tx: Tx, ctx: Context, input: unknown) {
  const o = openingInput.parse(input);
  return (async () => {
    await recallAccess(tx, ctx, "write");
    const evidence = await openingEvidence(tx, ctx, o),
      hours = await tx.scheduleHours.findFirst({
        where: { practiceId: ctx.practiceId, providerId: o.providerId, locationId: o.locationId },
      }),
      windows = hours ? windowsSchema.parse(hours.windows) : demoHours,
      rows = await latest(tx, ctx),
      matches = [];
    const busy = await tx.appointment.findMany({
        where: {
          practiceId: ctx.practiceId,
          status: { notIn: ["CANCELLED", "NO_SHOW"] },
          startsAt: { lt: evidence.end },
          endsAt: { gt: evidence.start },
        },
        select: { id: true, patientId: true, providerId: true, startsAt: true, endsAt: true },
        take: 5001,
      }),
      blocks = await tx.scheduleBlock.findMany({
        take: 5001,
        where: {
          practiceId: ctx.practiceId,
          providerId: o.providerId,
          active: true,
          startsAt: { lt: evidence.end },
          endsAt: { gt: evidence.start },
        },
      });
    if (busy.length > 5000 || blocks.length > 5000)
      throw new Error("Opening conflict capture exceeds 5,000 appointments.");
    for (const r of rows) {
      if (r.state !== "ACTIVE") continue;
      const p = preferenceInput.parse(r.preferences),
        end = new Date(+evidence.start + p.duration * 60000);
      if (
        !matchesPreference(p, o, evidence.start, end, ctx.timezone) ||
        !withinHours(evidence.start, end, ctx.timezone, windows) ||
        blocks.some((b) => b.startsAt < end && b.endsAt > evidence.start) ||
        busy.some(
          (a) =>
            a.id !== p.targetAppointmentId &&
            (a.providerId === o.providerId || a.patientId === r.patientId) &&
            a.startsAt < end &&
            a.endsAt > evidence.start,
        )
      )
        continue;
      const w = await record(tx, ctx, r.patientId, r.recordId);
      if (
        w.sourceStatus === "SOURCE_CHANGED" ||
        (p.targetAppointmentId &&
          (!w.target ||
            w.target.encounter ||
            !["SCHEDULED", "NO_SHOW", "CANCELLED"].includes(w.target.status)))
      )
        continue;
      if (
        r.kind === "WAITLIST" &&
        w.target &&
        w.target.status === "SCHEDULED" &&
        evidence.start >= w.target.startsAt
      )
        continue;
      const patient = await tx.patient.findFirstOrThrow({
        where: { practiceId: ctx.practiceId, id: r.patientId },
        select: { firstName: true, lastName: true, mrn: true },
      });
      matches.push({ ...w, patient });
    }
    matches.sort(
      (a, b) =>
        (a.row.dueOn?.toISOString() ?? a.preferences.fromOn).localeCompare(
          b.row.dueOn?.toISOString() ?? b.preferences.fromOn,
        ) || a.row.createdAt.getTime() - b.row.createdAt.getTime(),
    );
    return {
      opening: o,
      openingFingerprint: evidence.fingerprint,
      matches,
      timezone: ctx.timezone,
    };
  })();
}
export async function bookRecallOpening(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => bookRecallOpeningTx(tx, ctx, input));
}
export async function bookRecallOpeningTx(tx: Tx, ctx: Context, input: unknown) {
  const d = bookInput.parse(input);
  return (async () => {
    await recallAccess(tx, ctx, "write");
    await lock(tx, ctx, d.patientId);
    const old = await replay(tx, ctx, d);
    if (old) return { id: old.recordId };
    const w = await record(tx, ctx, d.patientId, d.recordId),
      evidence = await openingEvidence(tx, ctx, d.opening);
    if (
      w.row.version !== d.version ||
      w.basisFingerprint !== d.basisFingerprint ||
      w.row.state !== "ACTIVE"
    )
      throw new Error("Recall entry changed. Refresh before booking.");
    if (evidence.fingerprint !== d.openingFingerprint)
      throw new Error("Opening changed. Review the schedule again.");
    if (w.sourceStatus === "SOURCE_CHANGED")
      throw new Error("Clinician source review is required before booking this recall.");
    if (w.row.version >= 1000) throw new Error("Selected entry revision limit reached.");
    const end = new Date(+evidence.start + w.preferences.duration * 60000);
    if (!matchesPreference(w.preferences, d.opening, evidence.start, end, ctx.timezone))
      throw new Error("This opening no longer matches the patient's preferences.");
    if (
      w.row.kind === "WAITLIST" &&
      w.target?.status === "SCHEDULED" &&
      evidence.start >= w.target.startsAt
    )
      throw new Error("Choose an earlier opening than the existing appointment.");
    let appointmentId: string;
    if (w.preferences.targetAppointmentId) {
      if (!w.target || w.target.encounter)
        throw new Error("The existing appointment is unavailable for rescheduling.");
      const moved = await changeAppointmentTx(tx, ctx, {
        operation: "RESCHEDULE",
        appointmentId: w.target.id,
        version: w.target.version,
        operationKey: randomUUID(),
        reason: d.reason,
        reviewed: true,
        providerId: d.opening.providerId,
        locationId: d.opening.locationId,
        localStartsAt: d.opening.localStartsAt,
        duration: w.preferences.duration,
        visitReason: w.row.label,
      });
      appointmentId = moved.id;
      await confirmAppointmentTx(tx, ctx, appointmentId);
    } else
      appointmentId = (
        await createAppointmentTx(tx, ctx, {
          patientId: d.patientId,
          providerId: d.opening.providerId,
          locationId: d.opening.locationId,
          startsAt: evidence.start.toISOString(),
          duration: w.preferences.duration,
          reason: w.row.label,
          requireAvailability: true,
          confirmed: true,
          notificationChannels: [],
          notificationConsent: false,
        })
      ).id;
    const appointment = await tx.appointment.findFirstOrThrow({
      where: { practiceId: ctx.practiceId, patientId: d.patientId, id: appointmentId },
    });
    const r = await tx.recallRevision.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: d.patientId,
        recordId: d.recordId,
        version: d.version + 1,
        kind: w.row.kind,
        state: "BOOKED",
        patientConfirmed: true,
        sourceId: w.row.sourceId,
        label: w.row.label,
        dueOn: w.row.dueOn,
        preferences: json({ ...w.preferences, targetAppointmentId: appointment.id }),
        appointmentId: appointment.id,
        appointmentSnapshot: json(snapshotAppointment(appointment)),
        action: "BOOK",
        reason: d.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
        operationKey: d.operationKey,
        fingerprint: fingerprint(d),
      },
    });
    await audit(tx, ctx, "RECALL_BOOKED", "Patient", d.patientId, {
      recordId: d.recordId,
      appointmentId,
      revisionId: r.id,
      reason: d.reason,
    });
    return { id: d.recordId };
  })();
}
export async function recallRecordTx(tx: Tx, ctx: Context, patientId: string) {
  await recallAccess(tx, ctx);
  const where = { practiceId: ctx.practiceId, patientId },
    revisions = await tx.recallRevision.findMany({
      where,
      orderBy: [{ recordId: "asc" }, { version: "asc" }],
      take: 5001,
    }),
    contacts = await tx.recallContact.findMany({
      where,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 5001,
    });
  if (revisions.length > 5000 || contacts.length > 5000)
    throw new Error("Recall export exceeds complete evidence limits.");
  return {
    schemaVersion: 1,
    revisions,
    contacts,
    ...(can(ctx, "readChart")
      ? {
          clinicalSources: await tx.recallClinicalSource.findMany({
            where,
            orderBy: { createdAt: "asc" },
            take: 5001,
          }),
        }
      : {}),
  };
}
export async function recallOpeningChoices(ctx: Context) {
  return inPractice(ctx.practiceId, async (tx) => {
    await recallAccess(tx, ctx, "write");
    const cancellations = await tx.appointment.findMany({
      where: {
        practiceId: ctx.practiceId,
        status: "CANCELLED",
        startsAt: { gt: new Date(), lt: new Date(Date.now() + 90 * 86400000) },
      },
      select: { id: true, providerId: true, locationId: true, startsAt: true, endsAt: true },
      orderBy: { startsAt: "asc" },
      take: 101,
    });
    if (cancellations.length > 100)
      throw new Error("Cancellation selection exceeds 100 openings in the next 90 days.");
    return {
      cancellations: cancellations.map((a) => ({
        ...a,
        localStartsAt: formatInTimeZone(a.startsAt, ctx.timezone, "yyyy-MM-dd'T'HH:mm"),
        minutes: (+a.endsAt - +a.startsAt) / 60000,
      })),
      timezone: ctx.timezone,
    };
  });
}

export { record as recallSourceTx };

export { plans as recallPlansTx };
