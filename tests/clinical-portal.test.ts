import { Prisma, type ClinicalDocumentPublication } from "@prisma/client";
import { it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import { intakeFixture } from "./helpers/intake-fixture";
import {
  publicationPreview,
  publishDocument,
  withdrawDocument,
  portalClinicalWorkspace,
  portalClinicalDocument,
  clinicalWorkspace,
  saveConsentForm,
  consentForms,
  responseBasis,
  respondToConsent,
  reviewConsent,
  clinicalAccess,
} from "../src/lib/clinical-portal/service";
import { inPortal, disablePortalAccess } from "../src/lib/portal/auth";
import { intakePortalScope } from "../src/lib/intake/service";
import { addAddendum, issuePrescription } from "../src/lib/services";
import { correctPrescription } from "../src/lib/prescriptions/corrections";
import { prescriptionBasis } from "../src/lib/prescriptions/lifecycle";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
type F = Awaited<ReturnType<typeof intakeFixture>>;
const reason = "Private clinician approval reason must not reach patient portal";
async function command(
  f: F,
  kind: "VISIT_SUMMARY" | "PRESCRIPTION" = "VISIT_SUMMARY",
  id = f.encounterId,
) {
  const preview = await publicationPreview(f.doctor, f.patientId, kind, id);
  return {
    operationKey: randomUUID(),
    patientId: f.patientId,
    kind,
    sourceId: id,
    basisFingerprint: preview.basisFingerprint,
    title: "Approved patient summary",
    summary: "Only explicitly approved text",
    plan: "Approved plan",
    followUp: "Return as directed",
    reviewed: true,
    reason,
  };
}
async function admin(f: F) {
  await owner.membership.updateMany({
    where: { practiceId: f.doctor.practiceId, userId: f.doctor.userId },
    data: { roles: ["ADMIN", "OPTOMETRIST"] },
  });
  f.doctor.roles = ["ADMIN", "OPTOMETRIST"];
  return f;
}
async function form(f: F) {
  await admin(f);
  return saveConsentForm(f.doctor, {
    operationKey: randomUUID(),
    formId: "",
    version: 0,
    code: "TEST-CONSENT",
    title: "Synthetic practice consent",
    purpose: "Review this synthetic form",
    body: "This is the exact synthetic consent text.\nSecond line.",
    active: true,
    reviewed: true,
    reason: "Private form change reason",
  });
}
async function consentCommand(f: F, decision = "ACCEPT") {
  const w = await portalClinicalWorkspace(f.portal),
    form = w.forms[0],
    prior = w.responses.filter((r) => r.formId === form.formId).at(-1);
  return {
    operationKey: randomUUID(),
    formVersionId: form.id,
    previousId: prior?.id ?? "",
    version: prior?.version ?? 0,
    basisFingerprint: responseBasis(form, prior),
    decision,
    selfAttested: true,
  };
}
it("requires explicit publication and exposes only curated fields, with original source and signed PDF intact", async () => {
  const f = await intakeFixture(owner),
    before = await owner.encounter.findUniqueOrThrow({ where: { id: f.encounterId } });
  expect((await portalClinicalWorkspace(f.portal)).documents).toEqual([]);
  const result = await publishDocument(f.doctor, await command(f)),
    w = await portalClinicalWorkspace(f.portal);
  expect(w.documents[0].id).toBe(result.id);
  expect(w.documents[0].snapshot).toMatchObject({
    content: { summary: "Only explicitly approved text" },
  });
  expect(JSON.stringify(w)).not.toContain("Synthetic bilateral dry eye");
  expect(JSON.stringify(w)).not.toContain(reason);
  expect(await owner.encounter.findUniqueOrThrow({ where: { id: f.encounterId } })).toEqual(before);
  const pdf = await portalClinicalDocument(f.portal, result.id);
  expect(Buffer.from(pdf.bytes).subarray(0, 5).toString()).toBe("%PDF-");
});
it("withdraws future downloads while retaining immutable approval and withdrawal history", async () => {
  const f = await intakeFixture(owner),
    r = await publishDocument(f.doctor, await command(f)),
    p = (await clinicalWorkspace(f.doctor, f.patientId)).publications[0];
  await withdrawDocument(f.doctor, {
    operationKey: randomUUID(),
    patientId: f.patientId,
    publicationId: r.id,
    basisFingerprint: p.basisFingerprint,
    reason: "Withdraw reviewed copy",
    reviewed: true,
  });
  expect((await portalClinicalWorkspace(f.portal)).documents).toEqual([]);
  await expect(portalClinicalDocument(f.portal, r.id)).rejects.toThrow("unavailable");
  expect(
    await owner.clinicalDocumentPublicationEvent.count({ where: { publicationId: r.id } }),
  ).toBe(2);
});
it("rejects stale source evidence and invalidates a published summary after an addendum", async () => {
  const f = await intakeFixture(owner),
    d = await command(f),
    r = await publishDocument(f.doctor, d);
  await addAddendum(
    f.doctor,
    f.encounterId,
    "Private new addendum that must not be automatically published",
  );
  expect((await portalClinicalWorkspace(f.portal)).documents[0]).toMatchObject({
    available: false,
    snapshot: null,
  });
  await expect(portalClinicalDocument(f.portal, r.id)).rejects.toThrow("unavailable");
  await expect(publishDocument(f.doctor, { ...d, operationKey: randomUUID() })).rejects.toThrow(
    "changed",
  );
});
it("rejects duplicate publication and permits a newly approved copy after withdrawal", async () => {
  const f = await intakeFixture(owner),
    d = await command(f),
    r = await publishDocument(f.doctor, d);
  await expect(publishDocument(f.doctor, { ...d, operationKey: randomUUID() })).rejects.toThrow();
  const p = (await clinicalWorkspace(f.doctor, f.patientId)).publications[0];
  await withdrawDocument(f.doctor, {
    operationKey: randomUUID(),
    patientId: f.patientId,
    publicationId: r.id,
    basisFingerprint: p.basisFingerprint,
    reason: "Replace approved copy",
    reviewed: true,
  });
  const n = await publishDocument(f.doctor, { ...d, operationKey: randomUUID() });
  expect(await owner.clinicalDocumentPublication.findUnique({ where: { id: n.id } })).toMatchObject(
    { supersedesId: r.id },
  );
});
it("replays unchanged publication retries and rejects changed retry payloads", async () => {
  const f = await intakeFixture(owner),
    d = await command(f),
    a = await publishDocument(f.doctor, d);
  expect(await publishDocument(f.doctor, d)).toEqual(a);
  await expect(publishDocument(f.doctor, { ...d, summary: "Different" })).rejects.toThrow(
    "request key",
  );
});
it("requires a clinician for publication and clinical access for staff review", async () => {
  const f = await intakeFixture(owner),
    d = await command(f);
  await expect(publishDocument(f.technician, d)).rejects.toThrow("role");
  await expect(clinicalWorkspace(f.desk, f.patientId)).rejects.toThrow("role");
  await expect(saveConsentForm(f.doctor, {})).rejects.toThrow();
});
it("rejects cross-patient and cross-practice document access", async () => {
  const f = await intakeFixture(owner),
    other = await intakeFixture(owner),
    r = await publishDocument(f.doctor, await command(f));
  await expect(portalClinicalDocument(other.portal, r.id)).rejects.toThrow();
  await expect(
    publicationPreview(other.doctor, other.patientId, "VISIT_SUMMARY", f.encounterId),
  ).rejects.toThrow();
  await expect(
    publishDocument(f.doctor, { ...(await command(f)), patientId: other.patientId }),
  ).rejects.toThrow();
});
it("does not grant portal raw clinical publication, form, response, review or chart access", async () => {
  const f = await intakeFixture(owner);
  await form(f);
  await publishDocument(f.doctor, await command(f));
  await respondToConsent(f.portal, await consentCommand(f));
  await inPortal(f.portal, async (tx) => {
    await intakePortalScope(tx, f.portal);
    expect(await tx.clinicalDocumentPublication.findMany()).toEqual([]);
    expect(await tx.clinicalConsentFormVersion.findMany()).toEqual([]);
    expect(await tx.clinicalConsentResponse.findMany()).toEqual([]);
    expect(await tx.clinicalConsentReview.findMany()).toEqual([]);
    expect(await tx.encounter.findMany()).toEqual([]);
  });
});
it("preserves exact versioned patient decisions and separates review notes from patient visibility", async () => {
  const f = await intakeFixture(owner);
  await form(f);
  const d = await consentCommand(f),
    r = await respondToConsent(f.portal, d);
  expect(await respondToConsent(f.portal, d)).toEqual(r);
  const s = (await clinicalWorkspace(f.doctor, f.patientId)).responses[0];
  await reviewConsent(f.technician, {
    operationKey: randomUUID(),
    patientId: f.patientId,
    responseId: r.id,
    version: s.reviewVersion,
    basisFingerprint: s.basisFingerprint,
    decision: "REVIEWED",
    reason,
    reviewed: true,
  });
  const w = await portalClinicalWorkspace(f.portal);
  expect(w.responses[0]).toMatchObject({
    decision: "ACCEPT",
    reviewStatus: "REVIEWED",
    formSnapshot: { body: "This is the exact synthetic consent text.\nSecond line." },
  });
  expect(JSON.stringify(w)).not.toContain(reason);
  expect((await portalClinicalWorkspace(f.portal)).documents).toEqual([]);
});
it("does not transfer acceptance to new versions and retains withdrawal of a retired version", async () => {
  const f = await intakeFixture(owner);
  await form(f);
  await respondToConsent(f.portal, await consentCommand(f));
  const prior = (await portalClinicalWorkspace(f.portal)).responses[0],
    original = (await consentForms(f.doctor))[0];
  await saveConsentForm(f.doctor, {
    operationKey: randomUUID(),
    formId: original.formId,
    version: 1,
    code: original.code,
    title: original.title,
    purpose: original.purpose,
    body: "Changed exact form text for version two",
    active: false,
    reason: "Retire old form",
    reviewed: true,
  });
  const w = await portalClinicalWorkspace(f.portal);
  expect(w.forms).toEqual([]);
  expect(w.responses[0].decision).toBe("ACCEPT");
  await respondToConsent(f.portal, {
    operationKey: randomUUID(),
    formVersionId: prior.formVersionId,
    previousId: prior.id,
    version: prior.version,
    basisFingerprint: responseBasis(prior.formSnapshot, prior),
    decision: "WITHDRAW",
    selfAttested: true,
  });
  expect((await portalClinicalWorkspace(f.portal)).responses.at(-1)?.decision).toBe("WITHDRAW");
});
it("rejects stale consent forms, stale response chains and changed retries", async () => {
  const f = await intakeFixture(owner);
  await form(f);
  const d = await consentCommand(f);
  await respondToConsent(f.portal, d);
  await expect(respondToConsent(f.portal, { ...d, decision: "DECLINE" })).rejects.toThrow(
    "request key",
  );
  await expect(respondToConsent(f.portal, { ...d, operationKey: randomUUID() })).rejects.toThrow(
    "changed",
  );
  const newd = await consentCommand(f),
    old = (await consentForms(f.doctor))[0];
  await saveConsentForm(f.doctor, {
    operationKey: randomUUID(),
    formId: old.formId,
    version: 1,
    code: old.code,
    title: old.title,
    purpose: old.purpose,
    body: "A changed form offered in the second version",
    active: true,
    reason: "New version approval",
    reviewed: true,
  });
  await expect(respondToConsent(f.portal, newd)).rejects.toThrow("changed");
});
it("blocks consent and document access after portal revocation, including unchanged retries", async () => {
  const f = await intakeFixture(owner);
  await form(f);
  const d = await consentCommand(f);
  await respondToConsent(f.portal, d);
  const r = await publishDocument(f.doctor, await command(f));
  const a = await owner.portalAccess.findUniqueOrThrow({ where: { id: f.portal.accessId } });
  await disablePortalAccess(f.doctor, f.patientId);
  await expect(respondToConsent(f.portal, d)).rejects.toThrow();
  await expect(portalClinicalDocument(f.portal, r.id)).rejects.toThrow();
});
it("publishes current issued prescriptions without recording paper handoff and blocks corrected copies", async () => {
  const f = await intakeFixture(owner),
    parameters = {
      OD: {
        sphere: "-1.00",
        cylinder: "",
        axis: "",
        add: "",
        brand: "",
        baseCurve: "",
        diameter: "",
      },
      OS: {
        sphere: "-1.25",
        cylinder: "",
        axis: "",
        add: "",
        brand: "",
        baseCurve: "",
        diameter: "",
      },
      notes: "Patient instructions",
    },
    rx = await issuePrescription(f.doctor, {
      patientId: f.patientId,
      kind: "SPECTACLE",
      expiresAt: "2030-01-01",
      medicalReason: "",
      parameters,
    }),
    r = await publishDocument(f.doctor, await command(f, "PRESCRIPTION", rx.id));
  const w = await portalClinicalWorkspace(f.portal);
  expect(w.documents[0].snapshot).toMatchObject({ prescription: { parameters } });
  expect(await owner.prescriptionRelease.count({ where: { prescriptionId: rx.id } })).toBe(0);
  const source = await owner.prescription.findUniqueOrThrow({
    where: { id: rx.id },
    include: { release: true },
  });
  await correctPrescription(f.doctor, {
    prescriptionId: rx.id,
    operationKey: randomUUID(),
    basisFingerprint: prescriptionBasis(source),
    reason: "Private correction reason",
    reviewed: true,
    kind: "VOID",
  });
  await expect(portalClinicalDocument(f.portal, r.id)).rejects.toThrow("unavailable");
});
it("keeps publication, consent and review records immutable at the database boundary", async () => {
  const f = await intakeFixture(owner);
  await form(f);
  const r = await publishDocument(f.doctor, await command(f));
  await expect(
    owner.clinicalDocumentPublication.update({
      where: { id: r.id },
      data: { actorName: "Changed" },
    }),
  ).rejects.toThrow();
  await expect(
    owner.clinicalConsentFormVersion.updateMany({
      where: { practiceId: f.doctor.practiceId },
      data: { body: "Changed form" },
    }),
  ).rejects.toThrow();
});
it("serializes competing publication and consent decisions without duplicate visibility or split chains", async () => {
  const f = await intakeFixture(owner);
  await form(f);
  const d = await command(f),
    publication = await Promise.allSettled([
      publishDocument(f.doctor, d),
      publishDocument(f.doctor, { ...d, operationKey: randomUUID() }),
    ]);
  expect(publication.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const c = await consentCommand(f),
    decisions = await Promise.allSettled([
      respondToConsent(f.portal, c),
      respondToConsent(f.portal, { ...c, operationKey: randomUUID(), decision: "DECLINE" }),
    ]);
  expect(decisions.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect((await portalClinicalWorkspace(f.portal)).responses).toHaveLength(1);
});
it("rejects a superseded patient decision when staff attempt a stale review", async () => {
  const f = await intakeFixture(owner);
  await form(f);
  const r = await respondToConsent(f.portal, await consentCommand(f)),
    s = (await clinicalWorkspace(f.doctor, f.patientId)).responses[0];
  await respondToConsent(f.portal, await consentCommand(f, "DECLINE"));
  await expect(
    reviewConsent(f.doctor, {
      operationKey: randomUUID(),
      patientId: f.patientId,
      responseId: r.id,
      version: s.reviewVersion,
      basisFingerprint: s.basisFingerprint,
      decision: "REVIEWED",
      reason: "Stale staff review note",
      reviewed: true,
    }),
  ).rejects.toThrow();
  expect((await portalClinicalWorkspace(f.portal)).responses.at(-1)?.decision).toBe("DECLINE");
});
it("rejects forged portal ownership, session identity and membership contexts", async () => {
  const f = await intakeFixture(owner),
    other = await intakeFixture(owner);
  await expect(
    portalClinicalWorkspace({ ...f.portal, patientId: other.patientId }),
  ).rejects.toThrow();
  await expect(
    portalClinicalWorkspace({ ...f.portal, sessionId: other.portal.sessionId }),
  ).rejects.toThrow();
  await expect(
    clinicalWorkspace({ ...f.doctor, roles: ["ADMIN", "OPTOMETRIST"] }, f.patientId),
  ).rejects.toThrow("access changed");
  await expect(inPortal(f.portal, (tx) => clinicalAccess(tx, f.doctor))).rejects.toThrow(
    "Staff access",
  );
});
it("blocks minors and invalidated demographic bindings on every clinical portal read", async () => {
  const f = await intakeFixture(owner);
  await owner.patient.update({
    where: { id: f.patientId },
    data: { dateOfBirth: new Date("2020-01-02") },
  });
  await expect(portalClinicalWorkspace(f.portal)).rejects.toThrow();
});
it("fails database-level publication approval atomically if the patient-facing snapshot includes private keys", async () => {
  const f = await intakeFixture(owner),
    r = await publishDocument(f.doctor, await command(f)),
    original = await owner.clinicalDocumentPublication.findUniqueOrThrow({ where: { id: r.id } }),
    w = (await clinicalWorkspace(f.doctor, f.patientId)).publications[0];
  await withdrawDocument(f.doctor, {
    patientId: f.patientId,
    publicationId: r.id,
    basisFingerprint: w.basisFingerprint,
    operationKey: randomUUID(),
    reviewed: true,
    reason: "Withdraw before invalid raw publication test",
  });
  await expect(
    inPractice(f.doctor.practiceId, async (tx) => {
      await clinicalAccess(tx, f.doctor, "publish");
      await tx.clinicalDocumentPublication.create({
        data: {
          ...clonePublication(original),
          id: randomUUID(),
          snapshot: { ...(original.snapshot as object), privateChart: "Leak attempt" },
        },
      });
    }),
  ).rejects.toThrow("approved patient-facing");
  expect(await owner.clinicalDocumentPublication.count({ where: { patientId: f.patientId } })).toBe(
    1,
  );
});
it("requires an atomic publication event and rejects an altered publication PDF hash", async () => {
  const f = await intakeFixture(owner),
    r = await publishDocument(f.doctor, await command(f)),
    original = await owner.clinicalDocumentPublication.findUniqueOrThrow({ where: { id: r.id } }),
    w = (await clinicalWorkspace(f.doctor, f.patientId)).publications[0];
  await withdrawDocument(f.doctor, {
    patientId: f.patientId,
    publicationId: r.id,
    basisFingerprint: w.basisFingerprint,
    operationKey: randomUUID(),
    reviewed: true,
    reason: "Withdraw before missing approval test",
  });
  await expect(
    inPractice(f.doctor.practiceId, async (tx) => {
      await clinicalAccess(tx, f.doctor, "publish");
      await tx.clinicalDocumentPublication.create({
        data: { ...clonePublication(original), id: randomUUID() },
      });
    }),
  ).rejects.toThrow("approval event");
  await expect(
    inPractice(f.doctor.practiceId, async (tx) => {
      await clinicalAccess(tx, f.doctor, "publish");
      await tx.clinicalDocumentPublication.create({
        data: { ...clonePublication(original), id: randomUUID(), sha256: "0".repeat(64) },
      });
    }),
  ).rejects.toThrow("source changed");
});
it("keeps consent form administration separate from clinical-only roles and detects duplicate stable codes", async () => {
  const f = await intakeFixture(owner);
  await form(f);
  await expect(consentForms(f.technician)).rejects.toThrow("role");
  const old = (await consentForms(f.doctor))[0];
  await expect(
    saveConsentForm(f.doctor, {
      operationKey: randomUUID(),
      formId: "",
      version: 0,
      code: old.code,
      title: old.title,
      purpose: old.purpose,
      body: old.body,
      active: true,
      reason: "Duplicate form code",
      reviewed: true,
    }),
  ).rejects.toThrow("code already exists");
});
it("links consent decisions and staff publication to Patient Activity without treating read access as a chart change", async () => {
  const { patientActivity, latestPatientChange } = await import("../src/lib/patient-activity");
  const f = await intakeFixture(owner);
  await form(f);
  await respondToConsent(f.portal, await consentCommand(f));
  const a = await patientActivity(f.doctor, f.patientId, "changes");
  expect(
    a.items.some(
      (i) => i.action === "CLINICAL_CONSENT_RESPONDED" && i.href?.endsWith("/clinical-portal"),
    ),
  ).toBe(true);
  const before = await inPractice(f.doctor.practiceId, (tx) =>
    latestPatientChange(tx, f.doctor.practiceId, f.patientId),
  );
  await clinicalWorkspace(f.doctor, f.patientId);
  expect(
    await inPractice(f.doctor.practiceId, (tx) =>
      latestPatientChange(tx, f.doctor.practiceId, f.patientId),
    ),
  ).toEqual(before);
});

function clonePublication(r: ClinicalDocumentPublication) {
  return {
    ...r,
    sourceEvidence: r.sourceEvidence as Prisma.InputJsonValue,
    snapshot: r.snapshot as Prisma.InputJsonValue,
  };
}
it("keeps paper handoff and correction races free of reversed patient/Rx lock failures", async () => {
  const { releasePrescription } = await import("../src/lib/services");
  const f = await intakeFixture(owner),
    parameters = {
      OD: {
        sphere: "-1.00",
        cylinder: "",
        axis: "",
        add: "",
        brand: "",
        baseCurve: "",
        diameter: "",
      },
      OS: {
        sphere: "-1.25",
        cylinder: "",
        axis: "",
        add: "",
        brand: "",
        baseCurve: "",
        diameter: "",
      },
      notes: "Patient instructions",
    },
    rx = await issuePrescription(f.doctor, {
      patientId: f.patientId,
      kind: "SPECTACLE",
      expiresAt: "2030-01-01",
      medicalReason: "",
      parameters,
    }),
    original = await owner.prescription.findUniqueOrThrow({
      where: { id: rx.id },
      include: { release: true },
    });
  const outcomes = await Promise.allSettled([
    releasePrescription(f.desk, rx.id, "REFUSED", "Synthetic paper handoff"),
    correctPrescription(f.doctor, {
      prescriptionId: rx.id,
      kind: "VOID",
      operationKey: randomUUID(),
      basisFingerprint: prescriptionBasis(original),
      reason: "Synthetic concurrent correction",
      reviewed: true,
    }),
  ]);
  expect(outcomes.some((r) => r.status === "fulfilled")).toBe(true);
  for (const r of outcomes)
    if (r.status === "rejected") {
      expect(String(r.reason)).not.toMatch(/deadlock|timeout|transaction.*closed/i);
      expect(String(r.reason)).toMatch(/current prescriptions|release evidence changed/);
    }
});
it("rechecks adult eligibility before replaying an unchanged clinical consent request", async () => {
  const f = await intakeFixture(owner);
  await form(f);
  const d = await consentCommand(f);
  await respondToConsent(f.portal, d);
  await owner.patient.update({
    where: { id: f.patientId },
    data: { dateOfBirth: new Date("2020-01-02") },
  });
  await expect(respondToConsent(f.portal, d)).rejects.toThrow("adult");
});
