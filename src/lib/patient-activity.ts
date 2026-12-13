import { clinicalFieldLabels } from "./longitudinal/contract";
import { problemAccess } from "./problems/service";
import { insuranceRevisionChanges, evidenceSchema } from "./insurance/contract";
import { refractionFindingLabel, type StartingPointHistory } from "./refraction-workflow";
import { Prisma, type AuditEvent } from "@prisma/client";
import { z } from "zod";
import { authorize, can, audit, type Context } from "./auth";
import { inPractice, type Tx } from "./db";
import { detailLabels, type PatientDetails } from "./patient-details";
import {
  historyLabels,
  summarizeHistory,
  type HistoryKey,
  type HistorySections,
} from "./patient-history";

export { activityCategories } from "./patient-activity-types";
import type {
  ActivityCategory,
  ActivityItem,
  ActivityPage,
  UpdateStamp,
} from "./patient-activity-types";
export type { UpdateStamp } from "./patient-activity-types";
export const categorySchema = z.enum(["all", "changes", "reviews", "access"]);
const changes = [
  "RECALL_CREATE",
  "RECALL_UPDATE",
  "RECALL_REVIEW_SOURCE",
  "RECALL_CLOSE",
  "RECALL_REOPEN",
  "RECALL_CONTACT_RECORDED",
  "RECALL_BOOKED",
  "CLINICAL_CONVERSATION_PATIENT_MESSAGE",
  "CLINICAL_CONVERSATION_REPLY",
  "CLINICAL_CONVERSATION_NOTE",
  "CLINICAL_CONVERSATION_ROUTE",
  "CLINICAL_CONVERSATION_RESOLVE",
  "CLINICAL_CONVERSATION_REOPEN",
  "CLINICAL_DOCUMENT_PUBLISHED",
  "CLINICAL_DOCUMENT_WITHDRAWN",
  "CLINICAL_CONSENT_RESPONDED",
  "PATIENT_INTAKE_SUBMITTED",
  "CLINICAL_REFERRAL_CREATED",
  "CLINICAL_REFERRAL_PACKET_PREPARED",
  "CLINICAL_REFERRAL_DISPATCH_RECORDED",
  "CLINICAL_REFERRAL_DISPATCH_VOIDED",
  "CLINICAL_REFERRAL_CLOSED",
  "CLINICAL_REFERRAL_REOPENED",
  "CLINICAL_ORDER_FOLLOW_ASSIGN",
  "CLINICAL_ORDER_FOLLOW_CONTACT",
  "CLINICAL_ORDER_FOLLOW_EXCEPTION",
  "CLINICAL_ORDER_FOLLOW_REOPEN",
  "CLINICAL_ORDER_FOLLOW_VOID_CONTACT",
  "CLINICAL_ORDER_CREATED",
  "CLINICAL_ORDER_RESULT_ADDED",
  "CLINICAL_ORDER_RESULT_VOIDED",
  "CLINICAL_ORDER_CANCELLED",
  "OPTICAL_QUOTE_SAVED",
  "OPTICAL_ISSUE",
  "OPTICAL_IN_LAB",
  "OPTICAL_READY",
  "OPTICAL_DELIVERED",
  "OPTICAL_CANCEL",
  "OPTICAL_RETURN",
  "PRESCRIPTION_FITTING_FINALIZED",
  "CONTACT_LENS_FITTING_CHANGED",
  "PATIENT_PROBLEM_CHANGED",
  "MEDICATION_CHANGED",
  "CARE_PLAN_CHANGED",
  "BILLING_INVOICE_DRAFT_CREATED",
  "BILLING_INVOICE_DRAFT_SAVED",
  "BILLING_INVOICE_ISSUED",
  "BILLING_INVOICE_VOIDED",
  "BILLING_PAYMENT_RECORDED",
  "BILLING_CREDIT_ALLOCATED",
  "BILLING_ADJUSTMENT_RECORDED",
  "BILLING_ALLOCATION_REVERSED",
  "BILLING_ENTRY_REVERSED",
  "ELIGIBILITY_REQUESTED",
  "ELIGIBILITY_RESPONSE_RECEIVED",
  "ELIGIBILITY_REQUEST_FAILED",
  "ELIGIBILITY_SIMULATION_REVIEWED",
  "ELIGIBILITY_RESPONSE_DISMISSED",
  "INSURANCE_POLICY_ADDED",
  "INSURANCE_POLICY_UPDATED",
  "INSURANCE_STATUS_RECORDED",
  "INSURANCE_VERIFICATION_RECORDED",
  "INSURANCE_AUTHORIZATION_RECORDED",
  "INSURANCE_EVIDENCE_VOIDED",
  "APPOINTMENT_INSURANCE_REQUIREMENTS_UPDATED",
  "PATIENT_CREATED",
  "PATIENT_DETAILS_UPDATED",
  "HISTORY_UPDATED",
  "APPOINTMENT_CREATED",
  "APPOINTMENT_CONFIRMED",
  "APPOINTMENT_NOTICE_PREPARED",
  "APPOINTMENT_CHECKED_IN",
  "APPOINTMENT_IN_PROGRESS",
  "APPOINTMENT_COMPLETED",
  "APPOINTMENT_CANCELLED",
  "APPOINTMENT_SCHEDULED",
  "ENCOUNTER_STARTED",
  "ENCOUNTER_SAVED",
  "REFRACTION_STARTING_POINT_APPLIED",
  "REFRACTION_STARTING_POINT_UNDONE",
  "EXAM_PHRASE_INSERTED",
  "EXAM_PHRASE_UNDONE",
  "ENCOUNTER_SIGNED",
  "ADDENDUM_ADDED",
  "PRESCRIPTION_ISSUED",
  "PRESCRIPTION_VOIDED",
  "PRESCRIPTION_REPLACED",
  "PRESCRIPTION_RELEASED",
  "DOCUMENT_QUARANTINED",
  "DOCUMENT_SCAN_CLEAN",
  "DOCUMENT_SCAN_REJECTED",
  "MANUAL_REFRACTION_RECORDED",
  "INSTRUMENT_IMPORT_ACCEPTED",
];
const access = [
  "RECALL_VIEWED",
  "CLINICAL_CONVERSATIONS_VIEWED",
  "CLINICAL_PORTAL_VIEWED",
  "CLINICAL_PUBLICATION_PREVIEWED",
  "PATIENT_INTAKE_VIEWED",
  "CLINICAL_REFERRALS_VIEWED",
  "CLINICAL_REFERRAL_PACKET_DOWNLOADED",
  "CLINICAL_ORDERS_VIEWED",
  "OPTICAL_ORDER_VIEWED",
  "OPTICAL_LAB_PACKET_EXPORTED",
  "PRESCRIPTION_HANDOFF_VIEWED",
  "CONTACT_LENS_FITTINGS_VIEWED",
  "MEASUREMENT_TRENDS_VIEWED",
  "MEASUREMENT_TRENDS_EXPORTED",
  "PATIENT_PROBLEMS_VIEWED",
  "LONGITUDINAL_VIEWED",
  "BILLING_CHECKOUT_VIEWED",
  "BILLING_STATEMENT_VIEWED",
  "BILLING_STATEMENT_PDF_DOWNLOADED",
  "BILLING_STATEMENT_JSON_DOWNLOADED",
  "BILLING_REMITTANCE_VIEWED",
  "BILLING_REMITTANCE_SOURCE_DOWNLOADED",
  "BILLING_CLAIM_VIEWED",
  "BILLING_CLAIM_SOURCE_DOWNLOADED",
  "BILLING_ACCOUNT_VIEWED",
  "BILLING_INVOICE_PDF_VIEWED",
  "BILLING_RECEIPT_PDF_VIEWED",
  "INSURANCE_VIEWED",
  "CHART_VIEWED",
  "DEMOGRAPHICS_VIEWED",
  "ENCOUNTER_VIEWED",
  "REFRACTIONS_VIEWED",
  "PRESCRIPTION_VIEWED",
  "DOCUMENT_DOWNLOADED",
  "SIGNED_PDF_DOWNLOADED",
  "PATIENT_EXPORTED",
  "PATIENT_ACTIVITY_VIEWED",
  "INSTRUMENT_IMPORT_VIEWED",
  "INSTRUMENT_SOURCE_DOWNLOADED",
];
const categoryExpression = Prisma.sql`CASE
 WHEN a.action = 'HISTORY_UPDATED' AND EXISTS (SELECT 1 FROM "PatientHistoryRevision" r WHERE r."practiceId"=a."practiceId" AND r."patientId"=a."entityId" AND r.version::text=a.detail->>'version' AND r.before=r.after) THEN 'reviews'
 WHEN a.action IN (${Prisma.join(changes)}) THEN 'changes'
 WHEN a.action LIKE 'VISIT_CLOSURE_%' AND a.action <> 'VISIT_CLOSURE_VIEWED' THEN 'changes'
 WHEN a.action IN ('APPOINTMENT_RESCHEDULE','APPOINTMENT_NO_SHOW','APPOINTMENT_RESTORE_NO_SHOW') THEN 'changes'
 WHEN a.action IN ('VISIT_CLOSURE_VIEWED','APPOINTMENT_HISTORY_VIEWED') THEN 'access'
 WHEN a.action LIKE 'READINESS_%' AND a.action <> 'READINESS_VIEWED' THEN 'changes'
 WHEN a.action='READINESS_VIEWED' THEN 'access'
 WHEN a.action LIKE 'WORK_TASK_%' AND a.action <> 'WORK_TASK_VIEWED' THEN 'changes'
 WHEN a.action='WORK_TASK_VIEWED' THEN 'access'
 WHEN a.action LIKE 'BILLING_COLLECTION_%' THEN 'changes'
 WHEN a.action LIKE 'BILLING_STATEMENT_%' AND a.action NOT IN ('BILLING_STATEMENT_VIEWED','BILLING_STATEMENT_PDF_DOWNLOADED','BILLING_STATEMENT_JSON_DOWNLOADED') THEN 'changes'
 WHEN a.action = 'BILLING_REMITTANCE_REVIEWED' THEN 'reviews'
 WHEN a.action LIKE 'BILLING_REMITTANCE_%' AND a.action NOT IN ('BILLING_REMITTANCE_VIEWED','BILLING_REMITTANCE_SOURCE_DOWNLOADED') THEN 'changes'
 WHEN a.action = 'BILLING_CLAIM_REVIEWED' THEN 'reviews'
 WHEN a.action LIKE 'BILLING_CLAIM_%' AND a.action NOT IN ('BILLING_CLAIM_VIEWED','BILLING_CLAIM_SOURCE_DOWNLOADED') THEN 'changes'
 WHEN a.action='CLINICAL_CONSENT_REVIEWED' THEN 'reviews'
 WHEN a.action='PATIENT_INTAKE_RECONCILED' THEN 'reviews'
 WHEN a.action='CLINICAL_ORDER_FOLLOW_REVIEW' THEN 'reviews'
 WHEN a.action IN ('MEDICATIONS_RECONCILED','PATIENT_PROBLEMS_REVIEWED','HISTORY_REVIEWED','BILLING_INVOICE_REVIEWED') THEN 'reviews'
 WHEN a.action IN (${Prisma.join(access)}) THEN 'access'
 ELSE 'other' END`;
export async function historyUpdateStamps(tx: Tx, practiceId: string, patientId: string) {
  const rows = await tx.$queryRaw<
    { section: HistoryKey; name: string; at: Date }[]
  >`SELECT DISTINCT ON (section) section, "reviewerName" AS name, "createdAt" AS at FROM "PatientHistoryRevision" WHERE "practiceId"=${practiceId} AND "patientId"=${patientId} AND before IS DISTINCT FROM after ORDER BY section, version DESC`;
  return Object.fromEntries(
    rows.map((r) => [r.section, { name: r.name, at: r.at.toISOString() }]),
  ) as Partial<Record<HistoryKey, UpdateStamp>>;
}
export async function latestPatientChange(tx: Tx, practiceId: string, patientId: string) {
  const rows = await tx.$queryRaw<
    { at: Date; name: string }[]
  >`SELECT a."createdAt" AS at, a."actorName" AS name FROM "AuditEvent" a JOIN "PatientActivityLink" l ON l."practiceId"=a."practiceId" AND l."eventId"=a.id WHERE l."practiceId"=${practiceId} AND l."patientId"=${patientId} AND a.action <> 'PATIENT_CREATED' AND a.action NOT LIKE 'BILLING_%' AND a.action NOT LIKE 'OPTICAL_%' AND (${categoryExpression})='changes' ORDER BY a."createdAt" DESC, a.id DESC LIMIT 1`;
  return rows[0] ? { at: rows[0].at.toISOString(), name: rows[0].name } : null;
}
const cursorSchema = z.object({ at: z.iso.datetime(), id: z.string().min(1).max(200) }).strict();
export function decodeActivityCursor(cursor?: string) {
  if (!cursor) return null;
  if (cursor.length > 1000) throw new Error("Invalid activity cursor.");
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(cursor, "base64url").toString()));
  } catch {
    throw new Error("Invalid activity cursor.");
  }
}
export async function patientActivity(
  ctx: Context,
  patientId: string,
  category: ActivityCategory = "all",
  cursor?: string,
): Promise<ActivityPage> {
  await authorize(ctx, "readChart");
  categorySchema.parse(category);
  const boundary = decodeActivityCursor(cursor);
  return inPractice(ctx.practiceId, async (tx) => {
    const patient = await tx.patient.findFirst({
      where: { id: patientId, practiceId: ctx.practiceId },
      select: { id: true },
    });
    if (!patient) throw new Error("Patient not found.");
    await audit(tx, ctx, "PATIENT_ACTIVITY_VIEWED", "Patient", patientId);
    const rows = await tx.$queryRaw<(AuditEvent & { category: string })[]>(
      Prisma.sql`SELECT a.*, (${categoryExpression}) AS category FROM "AuditEvent" a JOIN "PatientActivityLink" l ON l."practiceId"=a."practiceId" AND l."eventId"=a.id WHERE l."practiceId"=${ctx.practiceId} AND l."patientId"=${patientId} ${!can(ctx, "billing") ? Prisma.sql`AND a.action NOT LIKE 'BILLING_%' AND a.action NOT LIKE 'OPTICAL_%'` : Prisma.empty} ${category !== "all" ? Prisma.sql`AND (${categoryExpression})=${category}` : Prisma.empty} ${boundary ? Prisma.sql`AND (a."createdAt", a.id)<(${new Date(boundary.at)}, ${boundary.id})` : Prisma.empty} ORDER BY a."createdAt" DESC, a.id DESC LIMIT 51`,
    );
    const page = rows.slice(0, 50);
    const versions = (action: string) =>
      page
        .filter((a) => a.action === action)
        .map((a) => (a.detail as { version?: number }).version)
        .filter((v): v is number => Number.isInteger(v));
    const history = await tx.patientHistoryRevision.findMany({
      where: {
        practiceId: ctx.practiceId,
        patientId,
        version: { in: [...versions("HISTORY_UPDATED"), ...versions("HISTORY_REVIEWED")] },
      },
    });
    const details = await tx.patientDetailsRevision.findMany({
      where: {
        practiceId: ctx.practiceId,
        patientId,
        version: { in: versions("PATIENT_DETAILS_UPDATED") },
      },
    });
    const insuranceActions = [
      "INSURANCE_POLICY_ADDED",
      "INSURANCE_POLICY_UPDATED",
      "INSURANCE_STATUS_RECORDED",
      "APPOINTMENT_INSURANCE_REQUIREMENTS_UPDATED",
    ];
    const insuranceRevisions = await tx.insuranceRevision.findMany({
      where: {
        practiceId: ctx.practiceId,
        patientId,
        workspaceVersion: { in: insuranceActions.flatMap(versions) },
      },
    });
    const insuranceEvidence = await tx.insuranceEvidence.findMany({
      where: {
        practiceId: ctx.practiceId,
        patientId,
        workspaceVersion: {
          in: [
            "INSURANCE_VERIFICATION_RECORDED",
            "INSURANCE_AUTHORIZATION_RECORDED",
            "INSURANCE_EVIDENCE_VOIDED",
          ].flatMap(versions),
        },
      },
    });
    const problemIds = page
      .filter((a) => a.action === "PATIENT_PROBLEM_CHANGED")
      .map((a) => (a.detail as { revisionId: string }).revisionId);
    if (
      problemIds.length ||
      page.some((a) => ["MEDICATION_CHANGED", "CARE_PLAN_CHANGED"].includes(a.action))
    )
      await problemAccess(tx, ctx);
    const problemChanges = problemIds.length
      ? await tx.patientProblemRevision.findMany({
          where: { practiceId: ctx.practiceId, patientId, id: { in: problemIds } },
        })
      : [];
    const problemBefore = problemChanges.length
      ? await tx.patientProblemRevision.findMany({
          where: {
            practiceId: ctx.practiceId,
            patientId,
            id: {
              in: problemChanges.map((p) => p.supersedesId).filter((id): id is string => !!id),
            },
          },
        })
      : [];
    const clinicalChanges = await tx.patientClinicalRevision.findMany({
      where: {
        practiceId: ctx.practiceId,
        patientId,
        id: {
          in: page
            .filter((a) => ["MEDICATION_CHANGED", "CARE_PLAN_CHANGED"].includes(a.action))
            .map((a) => (a.detail as { revisionId: string }).revisionId),
        },
      },
    });
    const clinicalBefore = clinicalChanges.length
      ? await tx.patientClinicalRevision.findMany({
          where: {
            practiceId: ctx.practiceId,
            patientId,
            id: { in: clinicalChanges.map((r) => r.supersedesId).filter((s): s is string => !!s) },
          },
        })
      : [];
    const items = page.map((a): ActivityItem => {
      const version = (a.detail as { version?: number }).version;
      const h = history.find((r) => r.version === version && a.action.startsWith("HISTORY_"));
      const d = details.find(
        (r) => r.version === version && a.action === "PATIENT_DETAILS_UPDATED",
      );
      const diff: ActivityItem["changes"] = [];
      if (a.action.startsWith("CLINICAL_REFERRAL_") && (a.detail as { reason?: string }).reason)
        diff.push({
          label: "Referral reason",
          before: "Original evidence retained",
          after: (a.detail as { reason: string }).reason,
        });
      if (a.action.startsWith("CLINICAL_ORDER_") && (a.detail as { reason?: string }).reason)
        diff.push({
          label: "Test order reason",
          before: "Original evidence retained",
          after: (a.detail as { reason: string }).reason,
        });
      if (a.action.startsWith("OPTICAL_") && (a.detail as { reason?: string }).reason)
        diff.push({
          label: "Optical order reason",
          before: "Earlier evidence preserved",
          after: (a.detail as { reason: string }).reason,
        });
      if (a.action === "PRESCRIPTION_FITTING_FINALIZED") {
        const d = a.detail as { reason: string; version: number };
        diff.push({
          label: "Fitting finalization",
          before: "Trial fitting evidence",
          after: "Final prescription issued from fitting version " + d.version,
        });
        diff.push({ label: "Finalization reason", before: "Not recorded", after: d.reason });
      }
      if (a.action === "CONTACT_LENS_FITTING_CHANGED") {
        const d = a.detail as { kind: string; reason: string; version: number };
        diff.push({
          label: "Trial fitting record",
          before: "Earlier evidence preserved",
          after: d.kind.toLowerCase().replaceAll("_", " ") + " · version " + d.version,
        });
        diff.push({ label: "Clinical record reason", before: "Not recorded", after: d.reason });
      }
      if (["PRESCRIPTION_VOIDED", "PRESCRIPTION_REPLACED"].includes(a.action)) {
        const correction = a.detail as { reason?: string; replacementId?: string };
        diff.push({
          label: "Prescription status",
          before: "Issued",
          after: a.action === "PRESCRIPTION_VOIDED" ? "Voided" : "Superseded",
        });
        if (correction.reason)
          diff.push({
            label: "Correction reason",
            before: "Not corrected",
            after: correction.reason,
          });
        if (correction.replacementId)
          diff.push({
            label: "Replacement record",
            before: "None",
            after: correction.replacementId,
          });
      }
      const clinical = clinicalChanges.find(
        (r) => r.id === (a.detail as { revisionId?: string }).revisionId,
      );
      if (clinical) {
        const before = clinicalBefore.find((r) => r.id === clinical.supersedesId)?.payload as
          Record<string, string> | undefined;
        for (const [key, value] of Object.entries(clinical.payload as Record<string, string>))
          if ((before?.[key] || "") !== value)
            diff.push({
              label:
                (clinical.kind === "MEDICATION" ? "Medication · " : "Care plan · ") +
                (clinicalFieldLabels[key] || key),
              before: before?.[key] || "Not documented",
              after: value || "Not documented",
            });
        if (clinical.workTaskId)
          diff.push({
            label: "Linked work choice",
            before: "See prior revision",
            after: clinical.taskDisposition,
          });
      }
      const problem = problemChanges.find(
        (p) => p.id === (a.detail as { revisionId?: string }).revisionId,
      );
      if (problem) {
        const before = problemBefore.find((p) => p.id === problem.supersedesId);
        for (const key of [
          "label",
          "code",
          "eye",
          "status",
          "verification",
          "onsetOn",
          "resolvedOn",
          "notes",
        ] as const)
          if ((before?.[key] || "") !== problem[key])
            diff.push({
              label: "Problem " + key,
              before: before?.[key] || "Not recorded",
              after: problem[key] || "Not recorded",
            });
      }
      const insuranceRevision = insuranceActions.includes(a.action)
        ? insuranceRevisions.find((r) => r.workspaceVersion === version)
        : null;
      if (insuranceRevision)
        diff.push(...insuranceRevisionChanges(insuranceRevision.before, insuranceRevision.after));
      const insuranceRecord = a.action.startsWith("INSURANCE_")
        ? insuranceEvidence.find((r) => r.workspaceVersion === version)
        : null;
      if (insuranceRecord) {
        const payload = evidenceSchema.parse(insuranceRecord.payload);
        diff.push({
          label:
            payload.kind === "VOID"
              ? "Voided insurance record"
              : payload.kind === "AUTHORIZATION"
                ? "Authorization"
                : "Benefit verification",
          before: "New history entry",
          after:
            payload.kind === "VOID"
              ? payload.reason
              : `${payload.status.toLowerCase().replaceAll("_", " ")} · ${payload.reference}`,
        });
      }

      if (a.action.startsWith("REFRACTION_STARTING_POINT_")) {
        const source = JSON.parse(
          (a.detail as { payload: string }).payload,
        ) as StartingPointHistory;
        for (const [key, value] of Object.entries(source.after))
          diff.push({
            label: refractionFindingLabel(key),
            before: source.before[key] || "Blank",
            after: value || "Blank",
          });
      }
      if (h && JSON.stringify(h.before) !== JSON.stringify(h.after))
        diff.push({
          label: historyLabels[h.section as HistoryKey],
          before: summarizeHistory(
            h.section as HistoryKey,
            h.before as HistorySections[HistoryKey],
          ),
          after: summarizeHistory(h.section as HistoryKey, h.after as HistorySections[HistoryKey]),
        });
      if (d)
        for (const key of Object.keys(detailLabels) as (keyof PatientDetails)[]) {
          const before = d.before as PatientDetails,
            after = d.after as PatientDetails;
          if (before[key] !== after[key])
            diff.push({
              label: detailLabels[key],
              before: before[key] || "Not provided",
              after: after[key] || "Not provided",
            });
        }
      const href =
        a.action.startsWith("RECALL_") &&
        typeof (a.detail as { recordId?: unknown }).recordId === "string"
          ? `/patients/${patientId}/recalls?entry=${(a.detail as { recordId: string }).recordId}`
          : a.action.startsWith("CLINICAL_CONVERSATION") &&
              typeof (a.detail as { conversationId?: unknown }).conversationId === "string"
            ? `/patients/${patientId}/messages?conversation=${(a.detail as { conversationId: string }).conversationId}`
            : [
                  "CLINICAL_DOCUMENT_",
                  "CLINICAL_CONSENT_",
                  "CLINICAL_PORTAL_",
                  "CLINICAL_PUBLICATION_",
                ].some((prefix) => a.action.startsWith(prefix))
              ? `/patients/${patientId}/clinical-portal`
              : a.action.startsWith("PATIENT_INTAKE_") &&
                  (a.detail as { submissionId?: string }).submissionId
                ? `/patients/${patientId}/intake?submission=${(a.detail as { submissionId: string }).submissionId}`
                : a.action.startsWith("CLINICAL_REFERRAL_") &&
                    (a.detail as { referralId?: string }).referralId
                  ? `/patients/${patientId}/referrals?referral=${(a.detail as { referralId: string }).referralId}`
                  : a.action.startsWith("CLINICAL_ORDER_") &&
                      (a.detail as { orderId?: string }).orderId
                    ? `/patients/${patientId}/orders?order=${(a.detail as { orderId: string }).orderId}`
                    : a.action.startsWith("OPTICAL_") && (a.detail as { orderId?: string }).orderId
                      ? `/optical/${(a.detail as { orderId: string }).orderId}`
                      : a.action === "CONTACT_LENS_FITTING_CHANGED"
                        ? `/patients/${patientId}/contact-lenses?episode=${(a.detail as { episodeId: string }).episodeId}`
                        : a.action.startsWith("BILLING_STATEMENT_") &&
                            typeof (a.detail as { statementId?: unknown }).statementId === "string"
                          ? `/statements/${(a.detail as { statementId: string }).statementId}`
                          : a.action.startsWith("BILLING_COLLECTION_")
                            ? `/patients/${patientId}/checkout`
                            : a.action.startsWith("BILLING_REMITTANCE_") &&
                                typeof (a.detail as { remittanceId?: unknown }).remittanceId ===
                                  "string"
                              ? `/remittances/${(a.detail as { remittanceId: string }).remittanceId}`
                              : a.action.startsWith("BILLING_CLAIM_") &&
                                  typeof (a.detail as { claimId?: unknown }).claimId === "string"
                                ? `/claims/${(a.detail as { claimId: string }).claimId}`
                                : a.action.startsWith("BILLING_")
                                  ? `/patients/${patientId}/billing`
                                  : a.action.startsWith("ELIGIBILITY_") ||
                                      a.action.startsWith("INSURANCE_") ||
                                      a.action === "APPOINTMENT_INSURANCE_REQUIREMENTS_UPDATED"
                                    ? `/patients/${patientId}/insurance`
                                    : a.entityType === "Encounter"
                                      ? `/encounters/${a.entityId}`
                                      : a.entityType === "Appointment"
                                        ? `/appointments/${a.entityId}`
                                        : a.entityType === "Prescription"
                                          ? `/prescriptions/${a.entityId}`
                                          : undefined;
      return {
        id: a.id,
        action:
          a.category === "reviews" && a.action === "HISTORY_UPDATED"
            ? "HISTORY_REVIEWED"
            : a.action,
        actor: a.actorName,
        at: a.createdAt.toISOString(),
        category: a.category,
        record: a.action.startsWith("RECALL_")
          ? "Recall / waitlist"
          : a.action.startsWith("CLINICAL_CONVERSATION")
            ? "Clinical conversation"
            : [
                  "CLINICAL_DOCUMENT_",
                  "CLINICAL_CONSENT_",
                  "CLINICAL_PORTAL_",
                  "CLINICAL_PUBLICATION_",
                ].some((prefix) => a.action.startsWith(prefix))
              ? "Portal documents / consent"
              : a.action.startsWith("PATIENT_INTAKE_")
                ? "Patient intake"
                : a.action.startsWith("CLINICAL_REFERRAL_")
                  ? "Referral / outside records"
                  : a.action.startsWith("CLINICAL_ORDER_")
                    ? "Test order / result"
                    : ["MEDICATION_CHANGED", "MEDICATIONS_RECONCILED"].includes(a.action)
                      ? "Medication history"
                      : a.action === "CARE_PLAN_CHANGED"
                        ? "Care plan"
                        : a.action.startsWith("PATIENT_PROBLEM")
                          ? "Persistent problems"
                          : a.action.startsWith("READINESS_") ||
                              a.action.startsWith("VISIT_CLOSURE_")
                            ? a.action.startsWith("VISIT_CLOSURE_")
                              ? "Visit checkout"
                              : "Visit preparation"
                            : a.action.startsWith("WORK_TASK_")
                              ? "Patient task"
                              : a.action.startsWith("BILLING_")
                                ? "Billing account"
                                : h
                                  ? historyLabels[h.section as HistoryKey]
                                  : a.entityType === "Patient"
                                    ? ["PATIENT_DETAILS_UPDATED", "DEMOGRAPHICS_VIEWED"].includes(
                                        a.action,
                                      )
                                      ? "Patient details"
                                      : "Patient chart"
                                    : a.entityType === "RefractionRecord"
                                      ? "Refraction"
                                      : a.entityType,
        href:
          (a.action.startsWith("READINESS_") || a.action.startsWith("VISIT_CLOSURE_")) &&
          typeof (a.detail as { encounterId?: unknown }).encounterId === "string"
            ? `/encounters/${(a.detail as { encounterId: string }).encounterId}/${a.action.startsWith("VISIT_CLOSURE_") ? "closure" : "readiness"}`
            : a.action.startsWith("WORK_TASK_") &&
                typeof (a.detail as { taskId?: unknown }).taskId === "string"
              ? `/work/${(a.detail as { taskId: string }).taskId}`
              : href,
        changes: diff,
      };
    });
    const last = page.at(-1);
    return {
      items,
      nextCursor:
        rows.length > 50 && last
          ? Buffer.from(JSON.stringify({ at: last.createdAt.toISOString(), id: last.id })).toString(
              "base64url",
            )
          : null,
    };
  });
}
