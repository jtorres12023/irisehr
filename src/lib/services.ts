import { rxAccess, lockPrescription, prescriptionStates } from "./prescriptions/lifecycle";
import type { Tx } from "./db";
import { validateBooking } from "./scheduling/booking";
import { appointmentActor, lockAppointmentPatient } from "./scheduling/revision";
import { appointmentMessage } from "./scheduling/notifications";
import {
  startingPointEventSchema,
  selectedStartingPoint,
  examSourceSchema,
  examPrescriptionValues,
  type StartingPointHistory,
} from "./refraction-workflow";
import { refractionSchema, type SourceSnapshot } from "./instruments/contract";
import { quickPhraseSchema, phraseEventSchema, type QuickPhrase } from "./exam-entry";
import { patientDetailsSchema, detailsFromPatient } from "./patient-details";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { audit, authorize, can, type Context } from "./auth";
import { inPractice } from "./db";
import {
  bilateralFields,
  findingsSchema,
  patientSchema,
  prescriptionSchema,
  templates,
  type Findings,
} from "./clinical";
import {
  historyKeySchema,
  historySchemas,
  readPatientHistory,
  summarizeHistory,
} from "./patient-history";
import { clinicalPdf } from "./pdf";
import { refractionViews } from "./instruments/contract";

export async function listExamQuickPhrases(ctx: Context): Promise<QuickPhrase[]> {
  await authorize(ctx, "chart");
  return inPractice(ctx.practiceId, async (tx) =>
    (
      await tx.examQuickPhrase.findMany({
        where: { practiceId: ctx.practiceId, authorId: ctx.userId, active: true },
        orderBy: [{ label: "asc" }, { id: "asc" }],
      })
    ).map((phrase) => ({
      id: phrase.id,
      version: phrase.version,
      label: phrase.label,
      text: phrase.text,
      target: quickPhraseSchema.shape.target.parse(phrase.target),
    })),
  );
}
export async function createExamQuickPhrase(ctx: Context, input: unknown): Promise<QuickPhrase> {
  await authorize(ctx, "chart");
  const data = quickPhraseSchema.parse(input);
  return inPractice(ctx.practiceId, async (tx) => {
    const phrase = await tx.examQuickPhrase.create({
      data: { ...data, practiceId: ctx.practiceId, authorId: ctx.userId },
    });
    await audit(tx, ctx, "QUICK_PHRASE_CREATED", "ExamQuickPhrase", phrase.id);
    return { id: phrase.id, version: phrase.version, ...data };
  });
}

export async function createPatient(ctx: Context, input: unknown, allowDuplicate = false) {
  await authorize(ctx, "patients");
  const data = patientSchema.parse(input);
  if (!can(ctx, "chart")) {
    data.allergies = "Unknown — not reviewed";
    data.medications = "Not reviewed";
    data.medicalHistory = "";
    data.ocularHistory = "";
  }
  return inPractice(ctx.practiceId, async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":patients"}))`;
    const dob = new Date(data.dateOfBirth + "T00:00:00.000Z");
    const duplicate = await tx.patient.findFirst({
      where: {
        practiceId: ctx.practiceId,
        firstName: { equals: data.firstName, mode: "insensitive" },
        lastName: { equals: data.lastName, mode: "insensitive" },
        dateOfBirth: dob,
      },
    });
    if (duplicate && !allowDuplicate)
      throw new Error(
        "A patient with this name and birth date already exists. Review the patient list or explicitly confirm a separate record.",
      );
    const patient = await tx.patient.create({
      data: {
        ...data,
        dateOfBirth: dob,
        practiceId: ctx.practiceId,
        mrn: "IR-" + randomUUID().slice(0, 8).toUpperCase(),
      },
    });
    await audit(tx, ctx, "PATIENT_CREATED", "Patient", patient.id, {
      duplicateConfirmed: !!duplicate,
    });
    return patient;
  });
}

export async function updatePatientDetails(
  ctx: Context,
  patientId: string,
  expectedVersion: number,
  input: unknown,
  allowDuplicate = false,
) {
  return inPractice(ctx.practiceId, (tx) =>
    updatePatientDetailsTx(tx, ctx, patientId, expectedVersion, input, allowDuplicate),
  );
}
export async function updatePatientDetailsTx(
  tx: Tx,
  ctx: Context,
  patientId: string,
  expectedVersion: number,
  input: unknown,
  allowDuplicate = false,
) {
  await authorize(ctx, "patients");
  z.number().int().nonnegative().parse(expectedVersion);
  const after = patientDetailsSchema.parse(input);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":patients"}))`;
  const patient = await tx.patient.findFirst({
    where: { id: patientId, practiceId: ctx.practiceId },
  });
  if (!patient) throw new Error("Patient not found.");
  if (patient.demographicsVersion !== expectedVersion)
    throw new Error("Patient details changed in another session. Reload and review before saving.");
  const before = detailsFromPatient(patient);
  const changedFields = (Object.keys(after) as (keyof typeof after)[]).filter(
    (key) => after[key] !== before[key],
  );
  if (!changedFields.length) return { version: expectedVersion, changed: false };
  const dob = new Date(after.dateOfBirth + "T00:00:00.000Z");
  const identityChanged = changedFields.some((key) =>
    ["firstName", "lastName", "dateOfBirth"].includes(key),
  );
  const duplicate =
    identityChanged &&
    (await tx.patient.findFirst({
      where: {
        practiceId: ctx.practiceId,
        id: { not: patientId },
        firstName: { equals: after.firstName, mode: "insensitive" },
        lastName: { equals: after.lastName, mode: "insensitive" },
        dateOfBirth: dob,
      },
    }));
  if (duplicate && !allowDuplicate)
    throw new Error(
      "A patient with this name and birth date already exists. Review possible duplicates before confirming this is the intended patient record.",
    );
  const result = await tx.patient.updateMany({
    where: { id: patientId, practiceId: ctx.practiceId, demographicsVersion: expectedVersion },
    data: { ...after, dateOfBirth: dob, demographicsVersion: { increment: 1 } },
  });
  if (result.count !== 1)
    throw new Error("Patient details changed in another session. Reload and review before saving.");
  await tx.patientDetailsRevision.create({
    data: {
      practiceId: ctx.practiceId,
      patientId,
      version: expectedVersion + 1,
      before,
      after,
      actorId: ctx.userId,
      actorName: ctx.name,
    },
  });
  await audit(tx, ctx, "PATIENT_DETAILS_UPDATED", "Patient", patientId, {
    version: expectedVersion + 1,
    fields: changedFields.join(", "),
    duplicateConfirmed: !!duplicate,
  });
  return { version: expectedVersion + 1, changed: true };
}

export async function updateHistory(
  ctx: Context,
  patientId: string,
  expectedVersion: number,
  sectionInput: unknown,
  input: unknown,
  reviewOnly = false,
) {
  return inPractice(ctx.practiceId, (tx) =>
    updateHistoryTx(tx, ctx, patientId, expectedVersion, sectionInput, input, reviewOnly),
  );
}
export async function updateHistoryTx(
  tx: Tx,
  ctx: Context,
  patientId: string,
  expectedVersion: number,
  sectionInput: unknown,
  input: unknown,
  reviewOnly = false,
) {
  await authorize(ctx, "chart");
  const section = historyKeySchema.parse(sectionInput);
  z.number().int().nonnegative().parse(expectedVersion);
  const patient = await tx.patient.findFirst({
    where: { id: patientId, practiceId: ctx.practiceId },
  });
  if (!patient) throw new Error("Patient not found.");
  if (patient.historyVersion !== expectedVersion)
    throw new Error(
      "History changed in another session. Reload the chart and review before saving.",
    );
  const history = readPatientHistory(patient);
  const before = history.sections[section];
  const after = reviewOnly ? before : historySchemas[section].parse(input);
  if (
    ("status" in after && after.status === "NOT_REVIEWED") ||
    ("text" in after && !after.text.trim())
  )
    throw new Error(
      "Record the history, patient uncertainty, or an explicit none reported before marking this section reviewed.",
    );
  if (reviewOnly && !history.reviews[section])
    throw new Error("Reconcile and save this section before using reviewed—no changes.");
  // Only server-derived identity and time are accepted as review evidence.
  history.sections = { ...history.sections, [section]: after };
  history.reviews[section] = {
    reviewerId: ctx.userId,
    reviewerName: ctx.name,
    reviewedAt: new Date().toISOString(),
  };
  const projection =
    section === "allergies"
      ? { allergies: summarizeHistory(section, after) }
      : "text" in after
        ? { [section]: after.text }
        : {};
  const result = await tx.patient.updateMany({
    where: { id: patientId, practiceId: ctx.practiceId, historyVersion: expectedVersion },
    data: {
      history: history as unknown as Prisma.InputJsonValue,
      historyVersion: { increment: 1 },
      ...projection,
    },
  });
  if (result.count !== 1)
    throw new Error(
      "History changed in another session. Reload the chart and review before saving.",
    );
  const changed = JSON.stringify(before) !== JSON.stringify(after);
  await tx.patientHistoryRevision.create({
    data: {
      practiceId: ctx.practiceId,
      patientId,
      version: expectedVersion + 1,
      section,
      kind: changed ? "UPDATE" : "REVIEW",
      before: before as Prisma.InputJsonValue,
      after: after as Prisma.InputJsonValue,
      reviewerId: ctx.userId,
      reviewerName: ctx.name,
    },
  });
  await audit(tx, ctx, changed ? "HISTORY_UPDATED" : "HISTORY_REVIEWED", "Patient", patientId, {
    section,
    version: expectedVersion + 1,
  });
  return expectedVersion + 1;
}

export async function createAppointment(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => createAppointmentTx(tx, ctx, input));
}
export async function createAppointmentTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "schedule");
  const data = z
    .object({
      requireAvailability: z.boolean().optional().default(false),
      notificationChannels: z
        .array(z.enum(["SMS", "EMAIL"]))
        .max(2)
        .default([]),
      notificationConsent: z.boolean().default(false),
      confirmed: z.boolean().default(false),
      patientId: z.string().min(1),
      providerId: z.string().min(1),
      locationId: z.string().min(1),
      startsAt: z.iso.datetime(),
      duration: z.coerce.number().int().min(10).max(180),
      reason: z.string().trim().min(1).max(300),
    })
    .parse(input);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":schedule"}))`;
  const { patient, startsAt, endsAt } = await validateBooking(tx, ctx, data);
  if (data.notificationChannels.length && !data.notificationConsent)
    throw new Error("Record permission before preparing an appointment notification.");
  if (
    data.notificationChannels.includes("SMS") &&
    !/^\+[1-9]\d{7,14}$/.test(patient.phone.replace(/[\s().-]/g, ""))
  )
    throw new Error(
      "SMS needs a verified phone number with country code, for example +12085550123.",
    );
  if (data.notificationChannels.includes("EMAIL") && !z.email().safeParse(patient.email).success)
    throw new Error("Add a valid patient email address before preparing email.");
  await appointmentActor(tx, ctx, "CREATED", "Appointment booked");
  const appointment = await tx.appointment.create({
    data: {
      practiceId: ctx.practiceId,
      patientId: data.patientId,
      providerId: data.providerId,
      locationId: data.locationId,
      startsAt,
      endsAt,
      reason: data.reason,
      confirmedAt: data.confirmed ? new Date() : null,
    },
  });
  for (const channel of new Set(data.notificationChannels)) {
    await tx.appointmentNotice.create({
      data: {
        practiceId: ctx.practiceId,
        appointmentId: appointment.id,
        channel,
        recipient: channel === "SMS" ? patient.phone.replace(/[\s().-]/g, "") : patient.email,
        body: appointmentMessage(ctx.practiceName, startsAt, ctx.timezone),
        consentBy: ctx.userId,
      },
    });
    await audit(tx, ctx, "APPOINTMENT_NOTICE_PREPARED", "Appointment", appointment.id, {
      channel,
      status: "NOT_CONFIGURED",
    });
  }
  if (data.confirmed) await audit(tx, ctx, "APPOINTMENT_CONFIRMED", "Appointment", appointment.id);
  await audit(tx, ctx, "APPOINTMENT_CREATED", "Appointment", appointment.id);
  return appointment;
}

export async function appointmentStatus(
  ctx: Context,
  id: string,
  status: string,
  expectedVersion?: number,
) {
  await authorize(ctx, "schedule");
  const target = z.enum(["CHECKED_IN", "CANCELLED"]).parse(status);
  return inPractice(ctx.practiceId, async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":schedule"}))`;
    await lockAppointmentPatient(tx, ctx, id);
    await appointmentActor(
      tx,
      ctx,
      target,
      target === "CHECKED_IN" ? "Patient checked in" : "Appointment cancelled by staff",
    );
    const changed = await tx.appointment.updateMany({
      where: {
        id,
        practiceId: ctx.practiceId,
        status: target === "CHECKED_IN" ? "SCHEDULED" : { in: ["SCHEDULED", "CHECKED_IN"] },
        ...(expectedVersion !== undefined ? { version: expectedVersion } : {}),
        encounter: { is: null },
      },
      data: { status: target },
    });
    if (changed.count !== 1)
      throw new Error("This appointment can no longer be changed to that status.");
    if (target === "CANCELLED")
      await tx.appointmentNotice.updateMany({
        where: { practiceId: ctx.practiceId, appointmentId: id, status: "NOT_CONFIGURED" },
        data: { status: "SUPPRESSED" },
      });
    await audit(tx, ctx, "APPOINTMENT_" + target, "Appointment", id);
  });
}

export async function startEncounter(
  ctx: Context,
  input: { patientId: string; template: string; appointmentId?: string },
) {
  return inPractice(ctx.practiceId, (tx) => startEncounterTx(tx, ctx, input));
}
export async function startEncounterTx(
  tx: Tx,
  ctx: Context,
  input: { patientId: string; template: string; appointmentId?: string },
  demo?: { clinicalOn: string; provenance: Prisma.InputJsonValue },
) {
  await authorize(ctx, "chart");
  const data = z
    .object({
      patientId: z.string().min(1),
      template: z.enum(
        Object.keys(templates) as [keyof typeof templates, ...(keyof typeof templates)[]],
      ),
      appointmentId: z.string().optional(),
    })
    .parse(input);

  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":schedule"}))`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":encounters"}))`;
  await appointmentActor(tx, ctx, "IN_PROGRESS", "Encounter started");
  const patient = await tx.patient.findFirst({
    where: { id: data.patientId, practiceId: ctx.practiceId },
  });
  if (!patient) throw new Error("Patient not found.");
  await tx.$queryRaw`SELECT id FROM "Patient" WHERE id=${patient.id} AND "practiceId"=${ctx.practiceId} FOR NO KEY UPDATE`;
  let providerId = ctx.userId;
  if (data.appointmentId) {
    const appointment = await tx.appointment.findFirst({
      where: { id: data.appointmentId, practiceId: ctx.practiceId, patientId: data.patientId },
      include: { encounter: true },
    });
    if (!appointment) throw new Error("Appointment not found.");
    if (appointment.encounter) return appointment.encounter;
    if (["CANCELLED", "COMPLETED", "NO_SHOW"].includes(appointment.status))
      throw new Error("This appointment cannot be started.");
    providerId = appointment.providerId;
  }
  const provider = await tx.membership.findFirst({
    where: {
      practiceId: ctx.practiceId,
      active: true,
      roles: { has: "OPTOMETRIST" },
      user: { active: true },
      ...(data.appointmentId || ctx.roles.includes("OPTOMETRIST") ? { userId: providerId } : {}),
    },
    orderBy: { userId: "asc" },
  });
  if (!provider) throw new Error("No active optometrist is available in this practice.");
  const encounter = await tx.encounter.create({
    data: {
      clinicalOn: demo ? new Date(demo.clinicalOn + "T00:00:00Z") : undefined,
      demoImport: demo?.provenance,
      practiceId: ctx.practiceId,
      patientId: data.patientId,
      providerId: provider.userId,
      template: data.template,
      appointmentId: data.appointmentId || null,
      findings: { measuredAt: new Date().toISOString() },
    },
  });
  if (data.appointmentId)
    await tx.appointment.update({
      where: { id: data.appointmentId },
      data: { status: "IN_PROGRESS" },
    });
  await audit(tx, ctx, "ENCOUNTER_STARTED", "Encounter", encounter.id);
  return encounter;
}

export async function listStartingPoints(
  ctx: Context,
  encounterId: string,
): Promise<StartingPointHistory[]> {
  await authorize(ctx, "readChart");
  return inPractice(ctx.practiceId, async (tx) =>
    (
      await tx.auditEvent.findMany({
        where: {
          practiceId: ctx.practiceId,
          entityType: "Encounter",
          entityId: encounterId,
          action: { in: ["REFRACTION_STARTING_POINT_APPLIED", "REFRACTION_STARTING_POINT_UNDONE"] },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      })
    ).map((event) => ({
      ...JSON.parse((event.detail as { payload: string }).payload),
      id: event.id,
      actorName: event.actorName,
      at: event.createdAt.toISOString(),
    })),
  );
}

export async function saveEncounter(
  ctx: Context,
  id: string,
  expectedVersion: number,
  input: unknown,
  diagnosis: string,
  procedureCodes: string,
  phraseEventsInput: unknown = [],
  startingPointsInput: unknown = [],
) {
  return inPractice(ctx.practiceId, (tx) =>
    saveEncounterTx(
      tx,
      ctx,
      id,
      expectedVersion,
      input,
      diagnosis,
      procedureCodes,
      phraseEventsInput,
      startingPointsInput,
    ),
  );
}
export async function saveEncounterTx(
  tx: Tx,
  ctx: Context,
  id: string,
  expectedVersion: number,
  input: unknown,
  diagnosis: string,
  procedureCodes: string,
  phraseEventsInput: unknown = [],
  startingPointsInput: unknown = [],
) {
  await authorize(ctx, "chart");
  const findings = findingsSchema.parse(input);
  const startingPoints = z.array(startingPointEventSchema).max(100).parse(startingPointsInput);
  const phraseEvents = z.array(phraseEventSchema).max(100).parse(phraseEventsInput);
  z.number().int().positive().parse(expectedVersion);
  z.string().max(5000).parse(diagnosis);
  z.string().max(1000).parse(procedureCodes);

  const prior = startingPoints.length
    ? await tx.encounter.findFirst({ where: { id, practiceId: ctx.practiceId } })
    : null;
  const copyState = { ...((prior?.findings as Findings) || {}) };
  const updated = await tx.encounter.updateMany({
    where: { id, practiceId: ctx.practiceId, status: "DRAFT", version: expectedVersion },
    data: { findings, diagnosis, procedureCodes, version: { increment: 1 } },
  });
  if (updated.count !== 1)
    throw new Error(
      "This chart changed in another session or was signed. Your text is still here. Copy your edits before reloading to review the latest chart.",
    );
  for (const event of startingPoints) {
    const record = await tx.refractionRecord.findFirst({
      where: { id: event.refractionId, practiceId: ctx.practiceId, encounterId: id },
    });
    if (!record) throw new Error("Choose a reviewed objective measurement from this encounter.");
    const measurements = refractionSchema.parse(record.measurements);
    let after = selectedStartingPoint(measurements, event.keys);
    if (
      Object.keys(event.before).length !== event.keys.length ||
      event.keys.some((k) => !(k in event.before))
    )
      throw new Error("Review every selected field before copying.");
    if (
      await tx.auditEvent.findFirst({
        where: {
          practiceId: ctx.practiceId,
          entityId: id,
          detail: { path: ["operationId"], equals: event.id },
        },
      })
    )
      throw new Error("This copy operation was already saved. Reload the exam.");
    if (event.kind === "UNDO") {
      if (!event.undoOf) throw new Error("Choose the copy operation to undo.");
      const originalEvent = await tx.auditEvent.findFirst({
        where: {
          practiceId: ctx.practiceId,
          entityType: "Encounter",
          entityId: id,
          action: "REFRACTION_STARTING_POINT_APPLIED",
          detail: { path: ["operationId"], equals: event.undoOf },
        },
      });
      if (
        !originalEvent ||
        (await tx.auditEvent.findFirst({
          where: {
            practiceId: ctx.practiceId,
            entityId: id,
            action: "REFRACTION_STARTING_POINT_UNDONE",
            detail: { path: ["undoOf"], equals: event.undoOf },
          },
        }))
      )
        throw new Error("This starting point cannot be undone again.");
      const original = JSON.parse(
        (originalEvent.detail as { payload: string }).payload,
      ) as StartingPointHistory;
      if (
        original.refractionId !== record.id ||
        Object.keys(original.after).length !== event.keys.length ||
        event.keys.some(
          (k) =>
            original.after[k] !== event.before[k] || (copyState[k] ?? "") !== original.after[k],
        )
      )
        throw new Error("These fields changed after the copy. Review them manually.");
      after = original.before;
    } else if (event.undoOf) throw new Error("A copy cannot reference an undo.");
    Object.assign(copyState, after);
    const payload = {
      operationId: event.id,
      kind: event.kind,
      refractionId: record.id,
      before: event.before,
      after,
      sourceName: (record.source as SourceSnapshot).name,
      source: record.source,
      sourceMeasurements: record.measurements,
      undoOf: event.undoOf,
    };
    await audit(
      tx,
      ctx,
      event.kind === "APPLY"
        ? "REFRACTION_STARTING_POINT_APPLIED"
        : "REFRACTION_STARTING_POINT_UNDONE",
      "Encounter",
      id,
      {
        operationId: event.id,
        ...(event.undoOf ? { undoOf: event.undoOf } : {}),
        payload: JSON.stringify(payload),
      },
    );
  }
  for (const field of bilateralFields)
    for (const eye of ["OD", "OS"]) {
      const value = findings[`${field.key}${eye}`] ?? "";
      const key = { practiceId: ctx.practiceId, encounterId: id, key: field.key, eye };
      await tx.measurement.upsert({
        where: { practiceId_encounterId_key_eye: key },
        create: {
          ...key,
          value,
          unit: field.unit,
          method: field.key === "iop" ? findings.iopMethod || "" : "Exam entry",
          measuredAt: new Date(findings.measuredAt),
          authorId: ctx.userId,
        },
        update: {
          value,
          method: field.key === "iop" ? findings.iopMethod || "" : "Exam entry",
          measuredAt: new Date(findings.measuredAt),
          authorId: ctx.userId,
        },
      });
    }
  for (const event of phraseEvents) {
    const phrase = await tx.examQuickPhrase.findFirst({
      where: {
        id: event.phraseId,
        practiceId: ctx.practiceId,
        authorId: ctx.userId,
        active: true,
      },
    });
    if (!phrase || phrase.target !== event.target)
      throw new Error("Choose an available personal phrase for this note field.");
    let snapshot: Prisma.InputJsonValue = {
      label: phrase.label,
      text: phrase.text,
      version: phrase.version,
      target: phrase.target,
    };
    if (event.kind === "UNDO") {
      if (!event.undoOf) throw new Error("Choose the phrase insertion to undo.");
      const original = await tx.examPhraseUse.findFirst({
        where: {
          id: event.undoOf,
          encounterId: id,
          practiceId: ctx.practiceId,
          actorId: ctx.userId,
          kind: "INSERT",
          phraseId: phrase.id,
          target: event.target,
        },
      });
      if (
        !original ||
        (await tx.examPhraseUse.findFirst({
          where: { practiceId: ctx.practiceId, encounterId: id, undoOf: original.id },
        }))
      )
        throw new Error("This phrase insertion cannot be undone again.");
      snapshot = original.snapshot as Prisma.InputJsonValue;
    } else if (event.undoOf) throw new Error("An insertion cannot reference an undo.");
    await tx.examPhraseUse.create({
      data: {
        ...event,
        practiceId: ctx.practiceId,
        encounterId: id,
        snapshot,
        actorId: ctx.userId,
        actorName: ctx.name,
      },
    });
    await audit(
      tx,
      ctx,
      event.kind === "INSERT" ? "EXAM_PHRASE_INSERTED" : "EXAM_PHRASE_UNDONE",
      "Encounter",
      id,
      {
        phraseId: phrase.id,
        phraseVersion: phrase.version,
        target: event.target,
        operationId: event.id,
      },
    );
  }
  await audit(tx, ctx, "ENCOUNTER_SAVED", "Encounter", id, { version: expectedVersion + 1 });
  return expectedVersion + 1;
}

export async function signEncounter(ctx: Context, id: string, expectedVersion: number) {
  return inPractice(ctx.practiceId, (tx) => signEncounterTx(tx, ctx, id, expectedVersion));
}
export async function signEncounterTx(tx: Tx, ctx: Context, id: string, expectedVersion: number) {
  await authorize(ctx, "sign");

  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))`;
  const encounter = await tx.encounter.findFirst({
    where: { id, practiceId: ctx.practiceId },
    include: {
      patient: true,
      phraseUses: { orderBy: { createdAt: "asc" } },
      measurements: true,
      refractions: { orderBy: { recordedAt: "asc" } },
    },
  });
  if (!encounter || encounter.status !== "DRAFT" || encounter.version !== expectedVersion)
    throw new Error("The chart has changed. Reload and review before signing.");
  if (encounter.providerId !== ctx.userId)
    throw new Error("Only the assigned optometrist may sign this encounter.");
  const findings = encounter.findings as Findings;
  if (!["complaint", "assessment", "plan"].every((key) => findings[key]?.trim()))
    throw new Error("Chief complaint, assessment, and plan are required before signing.");
  const startingPoints = (
    await tx.auditEvent.findMany({
      where: {
        practiceId: ctx.practiceId,
        entityType: "Encounter",
        entityId: id,
        action: { in: ["REFRACTION_STARTING_POINT_APPLIED", "REFRACTION_STARTING_POINT_UNDONE"] },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    })
  ).map((event) => ({
    ...JSON.parse((event.detail as { payload: string }).payload),
    actorName: event.actorName,
    at: event.createdAt.toISOString(),
  })) as StartingPointHistory[];
  const signedAt = new Date();
  const signedPdf = await clinicalPdf({
    practice: ctx.practiceName,
    address: ctx.address,
    patient: `${encounter.patient.firstName} ${encounter.patient.lastName}`,
    dob: encounter.patient.dateOfBirth.toISOString().slice(0, 10),
    mrn: encounter.patient.mrn,
    template: templates[encounter.template as keyof typeof templates],
    findings,
    diagnosis: encounter.diagnosis,
    procedures: encounter.procedureCodes,
    signedBy: ctx.name,
    signedAt: signedAt.toISOString(),
    allergies: encounter.patient.allergies,
    medications: encounter.patient.medications,
    history: encounter.patient.medicalHistory + "\n" + encounter.patient.ocularHistory,
    refractions: refractionViews(encounter.refractions),
    startingPoints,
    additionalHistory: [
      ...(encounter.clinicalOn
        ? [
            ["Clinical visit date", encounter.clinicalOn.toISOString().slice(0, 10)] as [
              string,
              string,
            ],
          ]
        : []),
      ...(encounter.demoImport
        ? [
            [
              "Fictional import provenance",
              "Automatically generated demo chart; no human clinical review or historical signature is asserted. Imported and signed at the actual time shown below.",
            ] as [string, string],
          ]
        : []),
      ...(["familyHistory", "eyeEvents"] as const).map((key): [string, string] => {
        const history = readPatientHistory(encounter.patient);
        return [
          key === "familyHistory"
            ? "Family history at signing"
            : "Eye surgeries and injuries at signing",
          summarizeHistory(key, history.sections[key]),
        ];
      }),
    ],
  });
  const snapshot = JSON.parse(
    JSON.stringify({
      encounter: {
        ...encounter,
        patient: undefined,
        measurements: undefined,
        refractions: undefined,
      },
      patient: encounter.patient,
      measurements: encounter.measurements,
      refractions: refractionViews(encounter.refractions),
      startingPoints,
      practice: { name: ctx.practiceName, address: ctx.address },
      signedAt,
      signedBy: ctx.name,
      signerId: ctx.userId,
      preparationHandoff: await tx.visitReadiness.findUnique({
        where: { practiceId_encounterId: { practiceId: ctx.practiceId, encounterId: id } },
        include: { events: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] } },
      }),
    }),
  ) as Prisma.InputJsonValue;
  const result = await tx.encounter.updateMany({
    where: { id, practiceId: ctx.practiceId, status: "DRAFT", version: expectedVersion },
    data: {
      status: "SIGNED",
      signedAt,
      signedBy: ctx.name,
      signedSnapshot: snapshot,
      signedPdf,
      version: { increment: 1 },
    },
  });
  if (result.count !== 1)
    throw new Error("The chart changed while signing. Review the latest version.");
  // Chart signing and operational checkout are separate actions.
  await audit(tx, ctx, "ENCOUNTER_SIGNED", "Encounter", id, { version: expectedVersion + 1 });
}

export async function addAddendum(ctx: Context, id: string, text: string) {
  return inPractice(ctx.practiceId, (tx) => addAddendumTx(tx, ctx, id, text));
}
export async function addAddendumTx(tx: Tx, ctx: Context, id: string, text: string) {
  await authorize(ctx, "sign");
  const note = z
    .string()
    .trim()
    .min(10, "Enter an addendum of at least 10 characters.")
    .max(10000)
    .parse(text);
  const encounter = await tx.encounter.findFirst({
    where: { id, practiceId: ctx.practiceId, status: "SIGNED" },
  });
  if (!encounter) throw new Error("A signed encounter is required.");
  await tx.addendum.create({
    data: {
      practiceId: ctx.practiceId,
      encounterId: id,
      authorId: ctx.userId,
      authorName: ctx.name,
      text: note,
    },
  });
  await audit(tx, ctx, "ADDENDUM_ADDED", "Encounter", id);
}

export async function issuePrescription(ctx: Context, input: unknown, sourceInput?: unknown) {
  return inPractice(ctx.practiceId, (tx) => issuePrescriptionTx(tx, ctx, input, sourceInput));
}
export async function issuePrescriptionTx(
  tx: Tx,
  ctx: Context,
  input: unknown,
  sourceInput?: unknown,
  correction?: { prescriptionId: string; basisFingerprint: string },
  fittingSource?: Prisma.InputJsonObject,
  demoProvenance?: Prisma.InputJsonValue,
) {
  await rxAccess(tx, ctx, "sign");
  const data = prescriptionSchema.parse(input);
  const source = sourceInput === undefined ? undefined : examSourceSchema.parse(sourceInput);
  const patient = await tx.patient.findFirst({
    where: { id: data.patientId, practiceId: ctx.practiceId },
  });
  if (!patient) throw new Error("Patient not found.");
  let examSource: Prisma.InputJsonValue | undefined;
  if (source) {
    if (data.kind !== "SPECTACLE")
      throw new Error("Manifest handoff is available for spectacle prescriptions only.");
    // Hold the source version stable through issuance, including concurrent saves/signing.
    await tx.$queryRaw`SELECT id FROM "Encounter" WHERE id=${source.encounterId} AND "practiceId"=${ctx.practiceId} FOR UPDATE`;
    const exam = await tx.encounter.findFirst({
      where: { id: source.encounterId, practiceId: ctx.practiceId, patientId: data.patientId },
    });
    if (!exam || exam.version !== source.version)
      throw new Error(
        "The source exam changed. Reload and review the latest manifest values before issuing.",
      );
    const copied = examPrescriptionValues(
      exam.findings as Findings,
      source.eyes,
      source.includeAdd,
    );
    for (const eye of ["OD", "OS"] as const) {
      const c = Number(data.parameters[eye].cylinder.replace("−", "-"));
      const convention = (exam.findings as Findings).cylinderConvention;
      if ((convention === "PLUS" && c < 0) || (convention === "MINUS" && c > 0))
        throw new Error("The final cylinder sign must match the reviewed exam convention.");
    }
    examSource = {
      ...source,
      status: exam.status,
      findings: exam.findings as Prisma.InputJsonValue,
      copied,
      reviewerId: ctx.userId,
      reviewerName: ctx.name,
      cylinderConvention: (exam.findings as Findings).cylinderConvention,
    };
  }
  const prescription = await tx.prescription.create({
    data: {
      ...data,
      practiceId: ctx.practiceId,
      expiresAt: new Date(data.expiresAt + "T00:00:00.000Z"),
      providerId: ctx.userId,
      providerName: ctx.name,
      issuedSnapshot: {
        ...(demoProvenance ? { demoImport: demoProvenance } : {}),
        patient: {
          firstName: patient.firstName,
          lastName: patient.lastName,
          dateOfBirth: patient.dateOfBirth.toISOString(),
          mrn: patient.mrn,
        },
        practice: { name: ctx.practiceName, address: ctx.address },
        provider: ctx.name,
        ...(examSource ? { examSource } : {}),
        ...(correction ? { correction } : {}),
        ...(fittingSource ? { fittingSource } : {}),
      },
    },
  });
  await audit(tx, ctx, "PRESCRIPTION_ISSUED", "Prescription", prescription.id);
  return prescription;
}

export async function releasePrescription(
  ctx: Context,
  id: string,
  outcome: string,
  acknowledgment: string,
) {
  return inPractice(ctx.practiceId, (tx) =>
    releasePrescriptionTx(tx, ctx, id, outcome, acknowledgment),
  );
}
export async function releasePrescriptionTx(
  tx: Tx,
  ctx: Context,
  id: string,
  outcome: string,
  acknowledgment: string,
) {
  await authorize(ctx, "patients");
  const data = z
    .object({
      outcome: z.enum(["ACKNOWLEDGED", "REFUSED"]),
      acknowledgment: z
        .string()
        .trim()
        .min(3, "Record the acknowledgment reference or refusal details.")
        .max(2000),
    })
    .parse({ outcome, acknowledgment });

  await rxAccess(tx, ctx, "patients");
  await lockPrescription(tx, ctx.practiceId, id);
  const prescription = await tx.prescription.findFirst({
    where: { id, practiceId: ctx.practiceId },
    include: { release: true },
  });
  if (!prescription || prescription.release)
    throw new Error("Prescription not found or release already recorded.");
  const states = await prescriptionStates(tx, ctx, [prescription]);
  if (states[id] !== "CURRENT") throw new Error("Only current prescriptions may be released.");
  await tx.prescriptionRelease.create({
    data: { ...data, prescriptionId: id, practiceId: ctx.practiceId, witnessId: ctx.userId },
  });
  await audit(tx, ctx, "PRESCRIPTION_RELEASED", "Prescription", id, { outcome: data.outcome });
}
