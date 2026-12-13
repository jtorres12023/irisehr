import { appointmentActor } from "../scheduling/revision";
import { eligibilityViews } from "../eligibility/views";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { authorize, audit, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { todayKey } from "../format";
import { daySchema, localInstant, shiftDay } from "../scheduling/calendar";
import {
  policySchema,
  evidenceSchema,
  requirementsSchema,
  defaultRequirements,
  insuranceReadiness,
  activeEvidence,
  type InsuranceData,
  type PolicyView,
  type EvidenceView,
  type PolicyData,
} from "./contract";
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const idSchema = z.string().min(1).max(200);
const stamp = (date: Date) => date.toISOString();
export function policyViews(
  rows: { id: string; version: number; data: unknown; updatedAt: Date }[],
): PolicyView[] {
  return rows.map((p) => ({
    id: p.id,
    version: p.version,
    data: policySchema.parse(p.data),
    updatedAt: stamp(p.updatedAt),
  }));
}
export function evidenceViews(
  rows: {
    id: string;
    policyId: string;
    policyVersion: number;
    demographicsVersion: number;
    workspaceVersion: number;
    kind: string;
    payload: unknown;
    supersedesId: string | null;
    documentIds: string[];
    actorName: string;
    createdAt: Date;
  }[],
): EvidenceView[] {
  return rows.map((e) => ({
    ...e,
    payload: evidenceSchema.parse(e.payload),
    createdAt: stamp(e.createdAt),
  }));
}
export async function lockInsuranceWorkspace(
  tx: Tx,
  ctx: Context,
  patientId: string,
  version: number,
) {
  idSchema.parse(patientId);
  z.number().int().nonnegative().parse(version);
  const before = await tx.patient.findFirst({
    where: { id: patientId, practiceId: ctx.practiceId },
  });
  if (!before) throw new Error("Patient not found.");
  const changed = await tx.patient.updateMany({
    where: { id: patientId, practiceId: ctx.practiceId, insuranceVersion: version },
    data: { insuranceVersion: { increment: 1 } },
  });
  if (changed.count !== 1)
    throw new Error(
      "Insurance changed in another session. Your entries remain here. Reload and review the latest records before saving.",
    );
  return tx.patient.findFirstOrThrow({ where: { id: patientId, practiceId: ctx.practiceId } });
}
export async function insuranceWorkspace(
  ctx: Context,
  patientId: string,
  appointmentId?: string,
): Promise<InsuranceData> {
  await authorize(ctx, "readInsurance");
  idSchema.parse(patientId);
  return inPractice(ctx.practiceId, async (tx) => {
    const patient = await tx.patient.findFirst({
      where: { id: patientId, practiceId: ctx.practiceId },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        mrn: true,
        dateOfBirth: true,
        demographicsVersion: true,
        insuranceStatus: true,
        insuranceVersion: true,
        insurance: true,
      },
    });
    if (!patient) throw new Error("Patient not found.");
    const policies = await tx.insurancePolicy.findMany({
      where: { practiceId: ctx.practiceId, patientId },
      orderBy: { createdAt: "asc" },
    });
    const evidence = await tx.insuranceEvidence.findMany({
      where: { practiceId: ctx.practiceId, patientId },
      orderBy: { workspaceVersion: "desc" },
    });
    const eligibilityRequests = await tx.eligibilityRequest.findMany({
      where: { practiceId: ctx.practiceId, patientId },
      include: { result: { include: { review: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    const revisions = await tx.insuranceRevision.findMany({
      where: { practiceId: ctx.practiceId, patientId },
      orderBy: { workspaceVersion: "desc" },
    });
    const documents = await tx.document.findMany({
      where: { practiceId: ctx.practiceId, patientId, category: "INSURANCE" },
      select: {
        id: true,
        name: true,
        status: true,
        insurancePurpose: true,
        insurancePolicyId: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
    });
    const providers = (
      await tx.membership.findMany({
        where: {
          practiceId: ctx.practiceId,
          active: true,
          roles: { has: "OPTOMETRIST" },
          user: { active: true },
        },
        include: { user: { select: { id: true, name: true } } },
      })
    ).map((m) => m.user);
    const locations = await tx.location.findMany({
      where: { practiceId: ctx.practiceId },
      select: { id: true, name: true },
    });
    const appointment = appointmentId
      ? await tx.appointment.findFirst({
          where: { id: appointmentId, practiceId: ctx.practiceId, patientId },
          select: {
            id: true,
            startsAt: true,
            providerId: true,
            locationId: true,
            insuranceRequirements: true,
          },
        })
      : null;
    if (appointmentId && !appointment) throw new Error("Appointment not found for this patient.");
    await audit(tx, ctx, "INSURANCE_VIEWED", "Patient", patientId);
    return {
      patient: { ...patient, dateOfBirth: patient.dateOfBirth.toISOString().slice(0, 10) },
      eligibilityRequests: eligibilityViews(eligibilityRequests),
      policies: policyViews(policies),
      evidence: evidenceViews(evidence),
      revisions: revisions.map((r) => ({ ...r, createdAt: stamp(r.createdAt) })),
      documents: documents.map((d) => ({ ...d, createdAt: stamp(d.createdAt) })),
      providers,
      locations,
      appointment: appointment
        ? {
            id: appointment.id,
            startsAt: stamp(appointment.startsAt),
            providerId: appointment.providerId,
            locationId: appointment.locationId,
            requirements: requirementsSchema.parse({
              ...defaultRequirements,
              ...(appointment.insuranceRequirements as object),
            }),
          }
        : null,
    };
  });
}
export async function saveInsurancePolicy(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => saveInsurancePolicyTx(tx, ctx, input));
}
export async function saveInsurancePolicyTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "insurance");
  const data = z
    .strictObject({
      patientId: idSchema,
      version: z.number().int().nonnegative(),
      policyId: idSchema.optional(),
      policy: policySchema,
    })
    .parse(input);
  return (async () => {
    const patient = await lockInsuranceWorkspace(tx, ctx, data.patientId, data.version);
    const existing = data.policyId
      ? await tx.insurancePolicy.findFirst({
          where: { id: data.policyId, patientId: data.patientId, practiceId: ctx.practiceId },
        })
      : null;
    if (data.policyId && !existing) throw new Error("Policy not found for this patient.");
    const others = await tx.insurancePolicy.findMany({
      where: {
        practiceId: ctx.practiceId,
        patientId: data.patientId,
        ...(data.policyId ? { id: { not: data.policyId } } : {}),
      },
    });
    if (
      data.policy.recordStatus === "CURRENT" &&
      others.some((row) => {
        const p = policySchema.parse(row.data);
        return (
          p.recordStatus === "CURRENT" &&
          p.kind === data.policy.kind &&
          p.priority === data.policy.priority &&
          (p.effectiveFrom || "0000") <= (data.policy.effectiveThrough || "9999") &&
          (p.effectiveThrough || "9999") >= (data.policy.effectiveFrom || "0000")
        );
      })
    )
      throw new Error(
        "Another current policy has this billing priority for overlapping dates in the same coverage type. Choose another priority or archive the old record.",
      );
    const policy = existing
      ? await tx.insurancePolicy.update({
          where: { id: existing.id },
          data: { data: json(data.policy), version: { increment: 1 } },
        })
      : await tx.insurancePolicy.create({
          data: { practiceId: ctx.practiceId, patientId: data.patientId, data: json(data.policy) },
        });
    const insuranceStatus =
      patient.insuranceStatus === "UNKNOWN" ? "POLICIES" : patient.insuranceStatus;
    await tx.patient.update({ where: { id: data.patientId }, data: { insuranceStatus } });
    await tx.insuranceRevision.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: data.patientId,
        policyId: policy.id,
        workspaceVersion: data.version + 1,
        before: json({ insuranceStatus: patient.insuranceStatus, policy: existing?.data || null }),
        after: json({ insuranceStatus, policy: data.policy }),
        actorId: ctx.userId,
        actorName: ctx.name,
      },
    });
    await audit(
      tx,
      ctx,
      existing ? "INSURANCE_POLICY_UPDATED" : "INSURANCE_POLICY_ADDED",
      "Patient",
      data.patientId,
      { policyId: policy.id, version: data.version + 1 },
    );
    return policy;
  })();
}
export async function recordInsuranceStatus(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => recordInsuranceStatusTx(tx, ctx, input));
}
export async function recordInsuranceStatusTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "insurance");
  const data = z
    .strictObject({
      patientId: idSchema,
      version: z.number().int().nonnegative(),
      status: z.enum(["UNKNOWN", "POLICIES", "SELF_PAY", "NONE_REPORTED"]),
      note: z.string().trim().min(3).max(1000),
    })
    .parse(input);
  await (async () => {
    const previous = await lockInsuranceWorkspace(tx, ctx, data.patientId, data.version);
    await tx.patient.update({
      where: { id: data.patientId },
      data: { insuranceStatus: data.status },
    });
    await tx.insuranceRevision.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: data.patientId,
        workspaceVersion: data.version + 1,
        before: { insuranceStatus: previous.insuranceStatus },
        after: { insuranceStatus: data.status, note: data.note },
        actorId: ctx.userId,
        actorName: ctx.name,
      },
    });
    await audit(tx, ctx, "INSURANCE_STATUS_RECORDED", "Patient", data.patientId, {
      version: data.version + 1,
    });
  })();
}
export async function recordInsuranceEvidence(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => recordInsuranceEvidenceTx(tx, ctx, input));
}
export async function recordInsuranceEvidenceTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "insurance");
  const data = z
    .strictObject({
      patientId: idSchema,
      version: z.number().int().nonnegative(),
      policyId: idSchema,
      demographicsVersion: z.number().int().nonnegative(),
      payload: evidenceSchema,
      documentIds: z.array(idSchema).max(10),
      supersedesId: idSchema.optional(),
    })
    .parse(input);
  return (async () => {
    if (data.payload.kind === "VERIFICATION" && data.payload.method === "ELIGIBILITY")
      throw new Error("Use the eligibility review action to record a provider response.");
    const patient = await lockInsuranceWorkspace(tx, ctx, data.patientId, data.version);
    const policy = await tx.insurancePolicy.findFirst({
      where: { practiceId: ctx.practiceId, patientId: data.patientId, id: data.policyId },
    });
    if (!policy) throw new Error("Policy not found for this patient.");
    const all = await tx.insuranceEvidence.findMany({
      where: { practiceId: ctx.practiceId, patientId: data.patientId, policyId: policy.id },
    });
    const live = activeEvidence(evidenceViews(all));
    let supersedesId = data.supersedesId;
    if (data.payload.kind === "AUTHORIZATION" && data.payload.number && !supersedesId) {
      const number = data.payload.number;
      supersedesId = live.find(
        (e) => e.payload.kind === "AUTHORIZATION" && e.payload.number === number,
      )?.id;
    }
    const original = supersedesId ? live.find((e) => e.id === supersedesId) : undefined;
    if (supersedesId && !original)
      throw new Error("Choose an active record from this policy to replace or void.");
    if (data.payload.kind === "VOID" && !original) throw new Error("Choose the record to void.");
    if (
      original &&
      data.payload.kind !== "VOID" &&
      (original.payload.kind !== data.payload.kind ||
        (data.payload.kind === "VERIFICATION" &&
          (original.payload.kind !== "VERIFICATION" ||
            original.payload.category !== data.payload.category ||
            original.payload.serviceDate !== data.payload.serviceDate)))
    )
      throw new Error("A replacement must refer to the same record type and verification scope.");
    if (data.payload.kind !== "VOID") {
      if (data.demographicsVersion !== patient.demographicsVersion)
        throw new Error(
          "Patient details changed since this page was opened. Reload and review the patient identity before recording verification or authorization.",
        );
      if (data.payload.checkedOn > todayKey(ctx.timezone))
        throw new Error("The external check date cannot be in the future.");
      const provider = await tx.membership.findFirst({
        where: {
          practiceId: ctx.practiceId,
          userId: data.payload.providerId,
          active: true,
          roles: { has: "OPTOMETRIST" },
          user: { active: true },
        },
      });
      const location = await tx.location.findFirst({
        where: { id: data.payload.locationId, practiceId: ctx.practiceId },
      });
      if (!provider || !location)
        throw new Error("Choose a provider and location in this practice.");
      if (policySchema.parse(policy.data).recordStatus !== "CURRENT")
        throw new Error("Restore the policy record before adding a verification or authorization.");
    }
    const docs = await tx.document.findMany({
      where: {
        id: { in: data.documentIds },
        practiceId: ctx.practiceId,
        patientId: data.patientId,
        insurancePolicyId: policy.id,
        category: "INSURANCE",
        status: "CLEAN",
      },
    });
    if (
      new Set(data.documentIds).size !== data.documentIds.length ||
      docs.length !== data.documentIds.length
    )
      throw new Error("Choose clean insurance documents belonging to this patient and policy.");
    if (data.payload.kind !== "VOID" && data.payload.method === "DOCUMENT" && !docs.length)
      throw new Error(
        "A document-based check needs at least one clean supporting insurance document.",
      );
    const row = await tx.insuranceEvidence.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: data.patientId,
        policyId: policy.id,
        policyVersion: policy.version,
        demographicsVersion: patient.demographicsVersion,
        workspaceVersion: data.version + 1,
        kind: data.payload.kind,
        payload: json(data.payload),
        policySnapshot: json({
          id: policy.id,
          version: policy.version,
          data: policy.data,
          patient: {
            firstName: patient.firstName,
            lastName: patient.lastName,
            dateOfBirth: patient.dateOfBirth.toISOString().slice(0, 10),
          },
        }),
        documentIds: data.documentIds,
        supersedesId,
        actorId: ctx.userId,
        actorName: ctx.name,
      },
    });
    await audit(
      tx,
      ctx,
      data.payload.kind === "VOID"
        ? "INSURANCE_EVIDENCE_VOIDED"
        : data.payload.kind === "AUTHORIZATION"
          ? "INSURANCE_AUTHORIZATION_RECORDED"
          : "INSURANCE_VERIFICATION_RECORDED",
      "Patient",
      data.patientId,
      { evidenceId: row.id, policyId: policy.id, version: data.version + 1 },
    );
    return row;
  })();
}
export async function saveInsuranceRequirements(ctx: Context, input: unknown) {
  await authorize(ctx, "insurance");
  const data = z
    .strictObject({
      patientId: idSchema,
      version: z.number().int().nonnegative(),
      appointmentId: idSchema,
      requirements: requirementsSchema,
    })
    .parse(input);
  await inPractice(ctx.practiceId, async (tx) => {
    await lockInsuranceWorkspace(tx, ctx, data.patientId, data.version);
    const appointment = await tx.appointment.findFirst({
      where: { id: data.appointmentId, practiceId: ctx.practiceId, patientId: data.patientId },
    });
    if (!appointment) throw new Error("Appointment not found for this patient.");
    if (["CANCELLED", "NO_SHOW"].includes(appointment.status))
      throw new Error("This appointment has been cancelled.");
    await appointmentActor(
      tx,
      ctx,
      "INSURANCE_REQUIREMENTS",
      "Appointment insurance preparation requirements reviewed",
    );
    await tx.appointment.update({
      where: { id: appointment.id },
      data: { insuranceRequirements: data.requirements },
    });
    await tx.insuranceRevision.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: data.patientId,
        workspaceVersion: data.version + 1,
        before: json({
          appointmentId: appointment.id,
          requirements: appointment.insuranceRequirements,
        }),
        after: { appointmentId: appointment.id, requirements: data.requirements },
        actorId: ctx.userId,
        actorName: ctx.name,
      },
    });
    await audit(tx, ctx, "APPOINTMENT_INSURANCE_REQUIREMENTS_UPDATED", "Patient", data.patientId, {
      appointmentId: appointment.id,
      version: data.version + 1,
    });
  });
}
export async function insurancePreparation(ctx: Context, date: string, days = 14) {
  await authorize(ctx, "insurance");
  daySchema.parse(date);
  z.number().int().min(1).max(31).parse(days);
  return inPractice(ctx.practiceId, async (tx) => {
    const rows = await tx.appointment.findMany({
      where: {
        practiceId: ctx.practiceId,
        status: { in: ["SCHEDULED", "CHECKED_IN"] },
        startsAt: {
          gte: localInstant(date + "T00:00", ctx.timezone),
          lt: localInstant(shiftDay(date, days) + "T00:00", ctx.timezone),
        },
      },
      include: {
        patient: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            mrn: true,
            demographicsVersion: true,
            insuranceStatus: true,
            insurancePolicies: true,
            insuranceEvidence: true,
          },
        },
      },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      take: 501,
    });
    await audit(tx, ctx, "INSURANCE_PREPARATION_VIEWED", "Schedule", ctx.practiceId);
    return {
      more: rows.length > 500,
      appointments: rows.slice(0, 500).map((a) => ({
        id: a.id,
        patientId: a.patientId,
        patientName: `${a.patient.firstName} ${a.patient.lastName}`,
        mrn: a.patient.mrn,
        startsAt: a.startsAt.toISOString(),
        readiness: insuranceReadiness(
          a.patient,
          policyViews(a.patient.insurancePolicies),
          evidenceViews(a.patient.insuranceEvidence),
          a.startsAt
            ? new Intl.DateTimeFormat("en-CA", {
                timeZone: ctx.timezone,
                year: "numeric",
                month: "2-digit",
                day: "2-digit",
              }).format(a.startsAt)
            : date,
          { ...defaultRequirements, ...(a.insuranceRequirements as object) },
          { providerId: a.providerId, locationId: a.locationId },
        ),
      })),
    };
  });
}
