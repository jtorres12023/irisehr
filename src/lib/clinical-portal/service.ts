import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { authorize, audit, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { assertWorkStaff } from "../work/access";
import { patientLock } from "../billing/service";
import { inPortal, inPortalTx, portalEvent, type PortalContext } from "../portal/auth";
import { intakePortalScope } from "../intake/service";
import { portalMutation, portalMutationTx } from "../portal/service";
import { fingerprint } from "../prescriptions/lifecycle";
import { textPdf } from "../pdf";
import {
  publicationInput,
  withdrawalInput,
  formInput,
  responseInput,
  consentReviewInput,
  safeForm,
  type ClinicalSnapshot,
} from "./contract";
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
export async function clinicalAccess(
  tx: Tx,
  ctx: Context,
  mode: "read" | "publish" | "forms" = "read",
) {
  await authorize(ctx, mode === "publish" ? "sign" : mode === "forms" ? "settings" : "readChart");
  await assertWorkStaff(tx, ctx);
  const [scope] = await tx.$queryRaw<
    { portal: string | null }[]
  >`SELECT current_setting('app.portal_patient_id',true) AS portal`;
  if (scope?.portal) throw new Error("Staff access is required.");
  await tx.$executeRaw`SELECT set_config('app.clinical_portal_actor',${ctx.userId},true)`;
}
export async function documentSource(
  tx: Tx,
  ctx: Context,
  patientId: string,
  kind: string,
  id: string,
) {
  const [r] = await tx.$queryRaw<
    { data: Prisma.JsonValue | null }[]
  >`SELECT clinical_staff_document_source(${ctx.practiceId},${patientId},${kind},${id}) AS data`;
  return r?.data ?? null;
}
export async function publicationPreview(
  ctx: Context,
  patientId: string,
  kind: "VISIT_SUMMARY" | "PRESCRIPTION",
  sourceId: string,
) {
  return inPractice(ctx.practiceId, async (tx) => {
    await clinicalAccess(tx, ctx);
    const patient = await patientLock(tx, ctx, patientId),
      source = await documentSource(tx, ctx, patientId, kind, sourceId);
    if (!source) throw new Error("Choose a signed visit or current issued prescription.");
    const s = source as unknown as {
      visitOn: string;
      signedBy: string;
      prescription: {
        provider: string;
        issuedPatient: ClinicalSnapshot["patient"];
        practice: ClinicalSnapshot["practice"];
      } & NonNullable<ClinicalSnapshot["prescription"]>;
    };
    const snapshot: ClinicalSnapshot =
      kind === "VISIT_SUMMARY"
        ? {
            schemaVersion: 1,
            kind,
            patient: {
              firstName: patient.firstName,
              lastName: patient.lastName,
              dateOfBirth: patient.dateOfBirth.toISOString(),
              mrn: patient.mrn,
            },
            practice: { name: ctx.practiceName, address: ctx.address },
            provider: s.signedBy,
            visitOn: s.visitOn,
            content: { title: "Visit summary", summary: "", plan: "", followUp: "" },
          }
        : {
            schemaVersion: 1,
            kind,
            patient: s.prescription.issuedPatient,
            practice: s.prescription.practice,
            provider: s.prescription.provider,
            prescription: {
              kind: s.prescription.kind,
              parameters: s.prescription.parameters,
              issuedAt: s.prescription.issuedAt,
              expiresAt: s.prescription.expiresAt,
              medicalReason: s.prescription.medicalReason,
            },
          };
    await audit(tx, ctx, "CLINICAL_PUBLICATION_PREVIEWED", "Patient", patientId, {
      sourceId,
      kind,
    });
    return {
      snapshot,
      basisFingerprint: fingerprint(source),
      sourceId,
      addenda:
        kind === "VISIT_SUMMARY"
          ? ((
              source as {
                addenda?: { id: string; text: string; authorName: string; createdAt: string }[];
              }
            ).addenda ?? [])
          : [],
    };
  });
}
async function staffReplay(
  tx: Tx,
  ctx: Context,
  model: "event" | "form" | "review",
  d: { operationKey: string },
) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":clinical:" + ctx.userId + ":" + d.operationKey}))`;
  const where = { practiceId: ctx.practiceId, actorId: ctx.userId, operationKey: d.operationKey };
  const old =
    model === "event"
      ? await tx.clinicalDocumentPublicationEvent.findFirst({ where })
      : model === "form"
        ? await tx.clinicalConsentFormVersion.findFirst({ where })
        : await tx.clinicalConsentReview.findFirst({ where });
  if (old && old.fingerprint !== fingerprint(d))
    throw new Error("This request key was used for different details.");
  return old;
}
export async function publishDocument(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => publishDocumentTx(tx, ctx, input));
}
export async function publishDocumentTx(tx: Tx, ctx: Context, input: unknown) {
  const d = publicationInput.parse(input);
  if (d.kind === "VISIT_SUMMARY" && d.summary.trim().length < 3)
    throw new Error("Write the patient-facing summary before publication.");
  return (async () => {
    await clinicalAccess(tx, ctx, "publish");
    await patientLock(tx, ctx, d.patientId);
    const old = await staffReplay(tx, ctx, "event", d);
    if (old) return { id: (old as { publicationId: string }).publicationId };
    const source = await documentSource(tx, ctx, d.patientId, d.kind, d.sourceId);
    if (!source || fingerprint(source) !== d.basisFingerprint)
      throw new Error("Clinical source changed. Reload and review the source again.");
    // Construct the entire allowlisted snapshot again inside the locked transaction.
    const p = await tx.patient.findFirstOrThrow({
        where: { practiceId: ctx.practiceId, id: d.patientId },
      }),
      pr = await tx.practice.findUniqueOrThrow({ where: { id: ctx.practiceId } }),
      s = source as unknown as {
        visitOn: string;
        signedBy: string;
        prescription: NonNullable<ClinicalSnapshot["prescription"]> & {
          provider: string;
          issuedPatient: ClinicalSnapshot["patient"];
          practice: ClinicalSnapshot["practice"];
        };
      };
    const snapshot: ClinicalSnapshot =
      d.kind === "VISIT_SUMMARY"
        ? {
            schemaVersion: 1,
            kind: d.kind,
            patient: {
              firstName: p.firstName,
              lastName: p.lastName,
              dateOfBirth: p.dateOfBirth.toISOString(),
              mrn: p.mrn,
            },
            practice: { name: pr.name, address: pr.address },
            provider: s.signedBy,
            visitOn: s.visitOn,
            content: { title: d.title, summary: d.summary, plan: d.plan, followUp: d.followUp },
          }
        : {
            schemaVersion: 1,
            kind: d.kind,
            patient: s.prescription.issuedPatient,
            practice: s.prescription.practice,
            provider: s.prescription.provider,
            prescription: {
              kind: s.prescription.kind,
              parameters: s.prescription.parameters,
              issuedAt: s.prescription.issuedAt,
              expiresAt: s.prescription.expiresAt,
              medicalReason: s.prescription.medicalReason,
            },
          };
    if (
      (await tx.clinicalDocumentPublication.count({
        where: { practiceId: ctx.practiceId, patientId: p.id },
      })) >= 1000
    )
      throw new Error("Clinical publication history limit reached.");
    const bytes = await clinicalPdf(snapshot),
      previous = await tx.clinicalDocumentPublication.findFirst({
        where: { practiceId: ctx.practiceId, patientId: p.id, kind: d.kind, sourceId: d.sourceId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      });
    const publication = await tx.clinicalDocumentPublication.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: p.id,
        kind: d.kind,
        sourceId: d.sourceId,
        sourceEvidence: json(source),
        snapshot: json(snapshot),
        pdf: bytes,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        supersedesId: previous?.id,
        actorId: ctx.userId,
        actorName: ctx.name,
      },
    });
    await tx.clinicalDocumentPublicationEvent.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: p.id,
        publicationId: publication.id,
        version: 1,
        kind: "PUBLISHED",
        reason: d.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
        operationKey: d.operationKey,
        fingerprint: fingerprint(d),
      },
    });
    await audit(tx, ctx, "CLINICAL_DOCUMENT_PUBLISHED", "Patient", p.id, {
      publicationId: publication.id,
      kind: d.kind,
      sourceId: d.sourceId,
      reason: d.reason,
    });
    return { id: publication.id };
  })();
}
export async function clinicalPdf(s: ClinicalSnapshot) {
  const sections: [string, string][] = [
    [
      "Patient",
      `${s.patient.firstName} ${s.patient.lastName} | DOB ${s.patient.dateOfBirth.slice(0, 10)} | ${s.patient.mrn}`,
    ],
    ["Clinician", s.provider],
  ];
  if (s.content)
    sections.push(
      ["Visit date", s.visitOn ?? ""],
      ["Summary", s.content.summary],
      ["Plan", s.content.plan],
      ["Follow-up", s.content.followUp],
    );
  if (s.prescription) {
    const p = s.prescription;
    sections.push(
      ["Prescription", p.kind],
      ["Issued / expires", `${p.issuedAt.slice(0, 10)} / ${p.expiresAt.slice(0, 10)}`],
      [
        "Right eye (OD)",
        Object.entries(p.parameters.OD)
          .map(([k, v]) => `${k}: ${v}`)
          .join(" | "),
      ],
      [
        "Left eye (OS)",
        Object.entries(p.parameters.OS)
          .map(([k, v]) => `${k}: ${v}`)
          .join(" | "),
      ],
      ["Instructions", p.parameters.notes],
      ["Medical expiration reason", p.medicalReason],
    );
  }
  return textPdf(
    s.content?.title ?? "Issued prescription",
    `${s.practice.name} | ${s.practice.address}`,
    sections,
  );
}
export async function withdrawDocument(ctx: Context, input: unknown) {
  const d = withdrawalInput.parse(input);
  return inPractice(ctx.practiceId, async (tx) => {
    await clinicalAccess(tx, ctx, "publish");
    await patientLock(tx, ctx, d.patientId);
    const old = await staffReplay(tx, ctx, "event", d);
    if (old) return { id: (old as { publicationId: string }).publicationId };
    const p = await tx.clinicalDocumentPublication.findFirst({
        where: { practiceId: ctx.practiceId, patientId: d.patientId, id: d.publicationId },
        select: { id: true, sha256: true },
      }),
      events = await tx.clinicalDocumentPublicationEvent.findMany({
        where: { practiceId: ctx.practiceId, publicationId: d.publicationId },
        orderBy: { version: "asc" },
      });
    if (!p || fingerprint({ publication: p, events }) !== d.basisFingerprint || events.length !== 1)
      throw new Error("Publication changed. Reload before withdrawing.");
    await tx.clinicalDocumentPublicationEvent.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: d.patientId,
        publicationId: p.id,
        version: 2,
        kind: "WITHDRAWN",
        reason: d.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
        operationKey: d.operationKey,
        fingerprint: fingerprint(d),
      },
    });
    await audit(tx, ctx, "CLINICAL_DOCUMENT_WITHDRAWN", "Patient", d.patientId, {
      publicationId: p.id,
      reason: d.reason,
    });
    return { id: p.id };
  });
}
export async function consentForms(ctx: Context) {
  return inPractice(ctx.practiceId, async (tx) => {
    await clinicalAccess(tx, ctx, "forms");
    const rows = await tx.clinicalConsentFormVersion.findMany({
      where: { practiceId: ctx.practiceId },
      orderBy: [{ code: "asc" }, { version: "desc" }],
      take: 2001,
    });
    if (rows.length > 2000)
      throw new Error("Consent form history exceeds the complete review limit.");
    return rows;
  });
}
export async function saveConsentForm(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => saveConsentFormTx(tx, ctx, input));
}
export async function saveConsentFormTx(tx: Tx, ctx: Context, input: unknown) {
  const d = formInput.parse(input);
  return (async () => {
    await clinicalAccess(tx, ctx, "forms");
    const old = await staffReplay(tx, ctx, "form", d);
    if (old) return { id: old.id };
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":consent-forms"}))`;
    const latest = d.formId
      ? await tx.clinicalConsentFormVersion.findFirst({
          where: { practiceId: ctx.practiceId, formId: d.formId },
          orderBy: { version: "desc" },
        })
      : null;
    if ((d.formId && !latest) || (latest?.version ?? 0) !== d.version)
      throw new Error("Consent form changed. Reload the latest version.");
    const row = await tx.clinicalConsentFormVersion.create({
      data: {
        practiceId: ctx.practiceId,
        formId: d.formId || randomUUID(),
        version: d.version + 1,
        code: d.code,
        title: d.title,
        purpose: d.purpose,
        body: d.body,
        active: d.active,
        reason: d.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
        operationKey: d.operationKey,
        fingerprint: fingerprint(d),
      },
    });
    await audit(tx, ctx, "CLINICAL_CONSENT_FORM_VERSIONED", "ClinicalConsentFormVersion", row.id, {
      code: row.code,
      version: row.version,
      active: row.active,
      reason: d.reason,
    });
    return { id: row.id };
  })();
}
export type FormSnapshot = ReturnType<typeof safeForm>;
export type PortalResponse = {
  id: string;
  formId: string;
  formVersionId: string;
  version: number;
  decision: string;
  formSnapshot: FormSnapshot;
  patientName: string;
  createdAt: Date;
  reviewStatus: string;
};
async function portalConsentData(tx: Tx, ctx: PortalContext) {
  const forms = await tx.$queryRaw<
      { data: FormSnapshot }[]
    >`SELECT clinical_portal_consent_forms(${ctx.practiceId},${ctx.patientId}) AS data`,
    responses = await tx.$queryRaw<
      PortalResponse[]
    >`SELECT * FROM clinical_portal_consent_responses(${ctx.practiceId},${ctx.patientId})`;
  if (forms.length > 500 || responses.length > 2000)
    throw new Error("Consent history exceeds the complete review limit. Contact the practice.");
  responses.sort((a, b) => a.formId.localeCompare(b.formId) || a.version - b.version);
  return { forms: forms.map((r) => r.data), responses };
}
export const responseBasis = (
  form: FormSnapshot,
  previous: Pick<PortalResponse, "id" | "version" | "decision" | "formVersionId"> | undefined,
) =>
  fingerprint({
    form,
    previous: previous
      ? {
          id: previous.id,
          version: previous.version,
          decision: previous.decision,
          formVersionId: previous.formVersionId,
        }
      : null,
  });
export async function respondToConsent(ctx: PortalContext, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => respondToConsentTx(tx, ctx, input));
}
export async function respondToConsentTx(tx: Tx, ctx: PortalContext, input: unknown) {
  const d = responseInput.parse(input);
  return portalMutationTx(
    tx,
    ctx,
    "CLINICAL_CONSENT",
    d,
    async (tx, p) => {
      const w = await portalConsentData(tx, ctx),
        prior = w.responses
          .filter(
            (r) =>
              r.formId ===
              (w.forms.find((f) => f.id === d.formVersionId)?.formId ??
                w.responses.find((r) => r.formVersionId === d.formVersionId)?.formId),
          )
          .at(-1),
        form =
          d.decision === "WITHDRAW"
            ? prior?.formSnapshot
            : w.forms.find((f) => f.id === d.formVersionId);
      if (w.responses.length >= 2000)
        throw new Error("Consent response history limit reached. Contact the practice.");
      if (
        !form ||
        form.id !== d.formVersionId ||
        (prior?.id ?? "") !== d.previousId ||
        (prior?.version ?? 0) !== d.version ||
        responseBasis(form, prior) !== d.basisFingerprint ||
        (d.decision === "WITHDRAW" && prior?.decision !== "ACCEPT")
      )
        throw new Error("Consent form or response changed. Reload before responding.");
      // Raw response SELECT is intentionally denied in portal scope. The guard validates the chain; return our generated id without RETURNING.
      const id = randomUUID();
      await tx.$executeRaw`INSERT INTO "ClinicalConsentResponse"(id,"practiceId","patientId","accessId","accessVersion","formId","formVersionId",version,"previousId",decision,"formSnapshot","patientName","selfAttested","operationKey",fingerprint) VALUES(${id},${ctx.practiceId},${p.id},${ctx.accessId},${ctx.accessVersion},${form.formId},${form.id},${d.version + 1},${d.previousId || null},${d.decision},${JSON.stringify(form)}::jsonb,${ctx.name},true,${d.operationKey},${fingerprint(d)})`;
      await portalEvent(
        tx,
        { practiceId: ctx.practiceId, patientId: ctx.patientId },
        "CLINICAL_CONSENT_RESPONDED",
        { responseId: id, decision: d.decision, formVersionId: form.id },
        `portal:${ctx.accessId}`,
        ctx.name,
      );
      return { id };
    },
    (tx) => intakePortalScope(tx, ctx),
  );
}
export async function portalClinicalWorkspace(ctx: PortalContext) {
  return inPortal(ctx, async (tx) => {
    await intakePortalScope(tx, ctx);
    const documents = await tx.$queryRaw<
      {
        id: string;
        kind: string;
        title: string;
        createdAt: Date;
        available: boolean;
        snapshot: ClinicalSnapshot | null;
      }[]
    >`SELECT * FROM clinical_portal_documents(${ctx.practiceId},${ctx.patientId})`;
    if (documents.length > 1000)
      throw new Error(
        "Clinical document history exceeds the complete review limit. Contact the practice.",
      );
    await portalEvent(
      tx,
      { practiceId: ctx.practiceId, patientId: ctx.patientId },
      "CLINICAL_DOCUMENTS_VIEWED",
      {},
      `portal:${ctx.accessId}`,
      ctx.name,
    );
    return { ...(await portalConsentData(tx, ctx)), documents };
  });
}
export async function portalClinicalDocument(ctx: PortalContext, id: string) {
  return inPortal(ctx, async (tx) => {
    await intakePortalScope(tx, ctx);
    const [file] = await tx.$queryRaw<
      { pdf: Uint8Array; sha256: string; snapshot: ClinicalSnapshot }[]
    >`SELECT * FROM clinical_portal_document_file(${ctx.practiceId},${ctx.patientId},${id})`;
    if (!file) throw new Error("Clinical document is unavailable. Contact the practice.");
    if (createHash("sha256").update(file.pdf).digest("hex") !== file.sha256)
      throw new Error("Document integrity check failed.");
    await portalEvent(
      tx,
      { practiceId: ctx.practiceId, patientId: ctx.patientId },
      "CLINICAL_DOCUMENT_DOWNLOADED",
      { publicationId: id, sha256: file.sha256 },
      `portal:${ctx.accessId}`,
      ctx.name,
    );
    return { bytes: file.pdf, name: `clinical-${id.replace(/[^a-zA-Z0-9-]/g, "")}.pdf` };
  });
}
export async function clinicalRecordTx(tx: Tx, ctx: Context, patientId: string) {
  await clinicalAccess(tx, ctx);
  const where = { practiceId: ctx.practiceId, patientId };
  const counts = [
    await tx.clinicalDocumentPublication.count({ where }),
    await tx.clinicalConsentResponse.count({ where }),
    await tx.clinicalConsentReview.count({ where }),
    await tx.portalEvent.count({ where: { ...where, kind: { startsWith: "CLINICAL_" } } }),
  ];
  if (counts[0] > 1000 || counts[1] > 2000 || counts[2] > 10000 || counts[3] > 10000)
    throw new Error("Clinical portal history exceeds the complete evidence limit.");
  return {
    schemaVersion: 1,
    portalEvents: await tx.portalEvent.findMany({
      where: { ...where, kind: { startsWith: "CLINICAL_" } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    publications: await tx.clinicalDocumentPublication.findMany({
      where,
      select: {
        id: true,
        kind: true,
        sourceId: true,
        sourceEvidence: true,
        snapshot: true,
        sha256: true,
        supersedesId: true,
        actorId: true,
        actorName: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    publicationEvents: await tx.clinicalDocumentPublicationEvent.findMany({
      where,
      orderBy: { createdAt: "asc" },
    }),
    consentResponses: await tx.clinicalConsentResponse.findMany({
      where,
      orderBy: { version: "asc" },
    }),
    consentReviews: await tx.clinicalConsentReview.findMany({ where, orderBy: { version: "asc" } }),
  };
}
export async function clinicalWorkspace(ctx: Context, patientId: string) {
  return inPractice(ctx.practiceId, async (tx) => {
    await clinicalAccess(tx, ctx);
    const patient = await patientLock(tx, ctx, patientId),
      record = await clinicalRecordTx(tx, ctx, patientId);
    if (record.publications.length > 1000 || record.consentResponses.length > 2000)
      throw new Error("Clinical portal history exceeds the complete review limit.");
    const visits = await tx.encounter.findMany({
        where: { practiceId: ctx.practiceId, patientId, status: "SIGNED" },
        select: { id: true, createdAt: true, clinicalOn: true, signedAt: true, signedBy: true },
        orderBy: { createdAt: "desc" },
        take: 101,
      }),
      prescriptions = await tx.prescription.findMany({
        where: { practiceId: ctx.practiceId, patientId },
        select: { id: true, kind: true, issuedAt: true, expiresAt: true },
        orderBy: { issuedAt: "desc" },
        take: 101,
      });
    if (visits.length > 100 || prescriptions.length > 100)
      throw new Error("Source selection exceeds the complete 100-source limit.");
    const publications = await Promise.all(
      record.publications.map(async (p) => {
        const events = record.publicationEvents.filter((e) => e.publicationId === p.id),
          withdrawn = events.some((e) => e.kind === "WITHDRAWN"),
          current = await documentSource(tx, ctx, patientId, p.kind, p.sourceId);
        return {
          ...p,
          events,
          status: withdrawn
            ? "WITHDRAWN"
            : current && fingerprint(current) === fingerprint(p.sourceEvidence)
              ? "PUBLISHED"
              : "SOURCE_CHANGED",
          basisFingerprint: fingerprint({ publication: { id: p.id, sha256: p.sha256 }, events }),
        };
      }),
    );
    const responses = record.consentResponses.map((r) => {
      const reviews = record.consentReviews.filter((v) => v.responseId === r.id),
        latest = reviews.at(-1),
        superseded = record.consentResponses.some(
          (n) => n.formId === r.formId && n.version > r.version,
        );
      return {
        ...r,
        reviews,
        status: superseded ? "SUPERSEDED" : (latest?.decision ?? "PENDING"),
        reviewVersion: reviews.length,
        basisFingerprint: fingerprint({ response: r, reviews }),
      };
    });
    await audit(tx, ctx, "CLINICAL_PORTAL_VIEWED", "Patient", patientId);
    return { patient, visits, prescriptions, publications, responses };
  });
}
export async function reviewConsent(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => reviewConsentTx(tx, ctx, input));
}
export async function reviewConsentTx(tx: Tx, ctx: Context, input: unknown) {
  const d = consentReviewInput.parse(input);
  return (async () => {
    await clinicalAccess(tx, ctx);
    await patientLock(tx, ctx, d.patientId);
    const old = await staffReplay(tx, ctx, "review", d);
    if (old) return { id: old.id };
    const response = await tx.clinicalConsentResponse.findFirst({
        where: { practiceId: ctx.practiceId, patientId: d.patientId, id: d.responseId },
      }),
      reviews = await tx.clinicalConsentReview.findMany({
        where: { practiceId: ctx.practiceId, responseId: d.responseId },
        orderBy: { version: "asc" },
      });
    if (
      !response ||
      reviews.length !== d.version ||
      fingerprint({ response, reviews }) !== d.basisFingerprint
    )
      throw new Error("Consent response or review changed. Reload before reviewing.");
    const row = await tx.clinicalConsentReview.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: d.patientId,
        responseId: d.responseId,
        version: d.version + 1,
        decision: d.decision,
        note: d.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
        operationKey: d.operationKey,
        fingerprint: fingerprint(d),
      },
    });
    await audit(tx, ctx, "CLINICAL_CONSENT_REVIEWED", "Patient", d.patientId, {
      responseId: response.id,
      reviewId: row.id,
      decision: d.decision,
      reason: d.reason,
    });
    return { id: row.id };
  })();
}
export async function consentInbox(ctx: Context) {
  return inPractice(ctx.practiceId, async (tx) => {
    await clinicalAccess(tx, ctx);
    const rows = await tx.$queryRaw<
      {
        id: string;
        patientId: string;
        firstName: string;
        lastName: string;
        mrn: string;
        title: string;
        decision: string;
        createdAt: Date;
        review: string;
      }[]
    >`SELECT r.id,r."patientId",p."firstName",p."lastName",p.mrn,r."formSnapshot"->>'title' AS title,r.decision,r."createdAt",COALESCE((SELECT v.decision FROM "ClinicalConsentReview" v WHERE v."practiceId"=r."practiceId" AND v."responseId"=r.id ORDER BY v.version DESC LIMIT 1),'PENDING') AS review FROM "ClinicalConsentResponse" r JOIN "Patient" p ON p."practiceId"=r."practiceId" AND p.id=r."patientId" WHERE r."practiceId"=${ctx.practiceId} AND NOT EXISTS(SELECT FROM "ClinicalConsentResponse" n WHERE n."practiceId"=r."practiceId" AND n."patientId"=r."patientId" AND n."formId"=r."formId" AND n.version>r.version) ORDER BY r."createdAt" DESC,r.id LIMIT 2001`;
    if (rows.length > 2000)
      throw new Error("Consent inbox exceeds the complete 2,000-response limit.");
    return rows;
  });
}
export async function clinicalPublicationFilesTx(tx: Tx, ctx: Context, patientId: string) {
  await clinicalAccess(tx, ctx);
  const [size] = await tx.$queryRaw<
    { bytes: bigint }[]
  >`SELECT COALESCE(SUM(octet_length(pdf)),0)::bigint AS bytes FROM "ClinicalDocumentPublication" WHERE "practiceId"=${ctx.practiceId} AND "patientId"=${patientId}`;
  if (size.bytes > BigInt(25 * 1024 * 1024))
    throw new Error("Clinical publication PDF export exceeds the 25 MB limit.");
  return tx.clinicalDocumentPublication.findMany({
    where: { practiceId: ctx.practiceId, patientId },
    select: { id: true, pdf: true, sha256: true },
  });
}

export { portalConsentData as portalConsentDataTx };
