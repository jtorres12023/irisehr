import { it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import { intakeFixture } from "./helpers/intake-fixture";
import {
  submitIntake,
  portalIntakeWorkspace,
  intakeWorkspace,
  intakeInbox,
  reviewIntake,
  intakeStaffAccess,
  intakePortalScope,
  intakeRecordTx,
} from "../src/lib/intake/service";
import { inPortal, resolvePortalSession, disablePortalAccess } from "../src/lib/portal/auth";
import { readPatientHistory } from "../src/lib/patient-history";
import {
  updateHistory,
  appointmentStatus,
  createAppointment,
  updatePatientDetails,
} from "../src/lib/services";
import { detailsFromPatient } from "../src/lib/patient-details";
import { latestPatientChange, patientActivity } from "../src/lib/patient-activity";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
type F = Awaited<ReturnType<typeof intakeFixture>>;
async function source(f: F, id: string) {
  return (await intakeWorkspace(f.doctor, f.patientId, id)).selected!;
}
async function command(f: F, id: string, field: string, decision = "KEEP", after: unknown = null) {
  const s = await source(f, id);
  return {
    patientId: f.patientId,
    submissionId: id,
    version: s.version,
    basisFingerprint: s.basisFingerprint,
    field,
    decision,
    after,
    identityVerified: false,
    note: "Synthetic explicit staff reconciliation — private note",
    operationKey: randomUUID(),
    reviewed: true,
  };
}
it("retains patient contact proposals without changing verified details or signed evidence", async () => {
  const f = await intakeFixture(owner),
    before = await owner.patient.findUniqueOrThrow({ where: { id: f.patientId } }),
    exam = await owner.encounter.findUniqueOrThrow({ where: { id: f.encounterId } }),
    r = await submitIntake(f.portal, f.contact),
    s = await source(f, r.id);
  expect(s.status).toBe("PENDING");
  expect(s.submission.data).toEqual(f.contact.data);
  expect(await owner.patient.findUnique({ where: { id: f.patientId } })).toEqual(before);
  expect(await owner.encounter.findUnique({ where: { id: f.encounterId } })).toEqual(exam);
});
it("captures versioned questionnaires and raw reported text without releasing existing clinical data", async () => {
  const f = await intakeFixture(owner),
    r = await submitIntake(f.portal, f.history),
    w = await portalIntakeWorkspace(f.portal);
  expect((await source(f, r.id)).submission.data).toEqual(f.history.data);
  expect(w.submissions[0].formSnapshot).toMatchObject({ schemaVersion: 1, kind: "HISTORY" });
  expect(JSON.stringify(w)).not.toContain("Legacy ocular history");
  expect(JSON.stringify(w)).not.toContain("Private staff scheduling narrative");
  expect(w.submissions[0].pending).toHaveLength(7);
});
it("shows only safe upcoming visit context and rejects foreign or stale appointment binding", async () => {
  const f = await intakeFixture(owner),
    other = await intakeFixture(owner),
    w = await portalIntakeWorkspace(f.portal);
  expect(w.appointments.map((a) => a.id)).toEqual([f.appointmentId]);
  await expect(
    submitIntake(f.portal, { ...f.history, appointmentId: other.appointmentId }),
  ).rejects.toThrow(/Visit changed/);
  await expect(submitIntake(f.portal, { ...f.history, appointmentVersion: 0 })).rejects.toThrow(
    /Visit changed/,
  );
  const raw = await inPortal(f.portal, async (tx) => {
    await intakePortalScope(tx, f.portal);
    return tx.appointment.findMany({ where: { practiceId: f.doctor.practiceId } });
  });
  expect(raw).toEqual([]);
});
it("retains original visit context after cancellation without editing the visit", async () => {
  const f = await intakeFixture(owner),
    r = await submitIntake(f.portal, f.history);
  await appointmentStatus(f.doctor, f.appointmentId, "CANCELLED", 1);
  const s = await source(f, r.id);
  expect(s.submission.appointmentSnapshot).toMatchObject({ status: "SCHEDULED", version: 1 });
  expect(s.appointment?.status).toBe("CANCELLED");
  expect(s.status).toBe("PENDING");
});
it("corrections preserve originals and block stale review of superseded submissions", async () => {
  const f = await intakeFixture(owner),
    a = await submitIntake(f.portal, f.contact),
    old = await command(f, a.id, "phone"),
    b = await submitIntake(f.portal, {
      ...f.contact,
      operationKey: randomUUID(),
      supersedesId: a.id,
      data: { phone: "+12085550888" },
    });
  expect((await source(f, a.id)).status).toBe("SUPERSEDED");
  expect((await source(f, b.id)).status).toBe("PENDING");
  await expect(reviewIntake(f.doctor, old)).rejects.toThrow(/evidence changed/);
  expect((await source(f, a.id)).submission.data).toEqual(f.contact.data);
  await expect(
    submitIntake(f.portal, { ...f.contact, operationKey: randomUUID(), supersedesId: a.id }),
  ).rejects.toThrow(/latest submission/);
});
it("does not expose questionnaires or notes to registration staff", async () => {
  const f = await intakeFixture(owner),
    h = await submitIntake(f.portal, f.history),
    c = await submitIntake(f.portal, f.contact),
    w = await intakeInbox(f.desk, { kind: "HISTORY", status: "ALL" });
  expect(w.total).toBe(1);
  expect(w.rows[0].id).toBe(c.id);
  expect(JSON.stringify(w)).not.toContain(f.history.data.medications.text);
  await expect(intakeWorkspace(f.desk, f.patientId, h.id)).rejects.toThrow(/unavailable/);
  await expect(reviewIntake(f.desk, await command(f, h.id, "medications"))).rejects.toThrow(
    /unavailable/,
  );
});
it("accepts an explicitly reconciled clinical value through its normal attributed history revision", async () => {
  const f = await intakeFixture(owner),
    r = await submitIntake(f.portal, f.history),
    p = await owner.patient.findUniqueOrThrow({ where: { id: f.patientId } }),
    text =
      readPatientHistory(p).sections.medications.text +
      "\nPatient-reported medication history reviewed by staff.";
  await reviewIntake(f.technician, await command(f, r.id, "medications", "ACCEPT", { text }));
  const s = await source(f, r.id);
  expect(s.reviews[0].historyRevisionId).not.toBeNull();
  expect(s.reviews[0].actorId).toBe(f.technician.userId);
  expect((await owner.patient.findUniqueOrThrow({ where: { id: f.patientId } })).medications).toBe(
    text,
  );
  expect(s.submission.data).toEqual(f.history.data);
});
it("requires deliberate structured allergy reconciliation and never infers no known allergies", async () => {
  const f = await intakeFixture(owner),
    r = await submitIntake(f.portal, f.history);
  await expect(
    reviewIntake(
      f.doctor,
      await command(f, r.id, "allergies", "ACCEPT", {
        status: "NONE",
        notes: "Contradictory allergy note",
        entries: [],
      }),
    ),
  ).rejects.toThrow();
  await reviewIntake(
    f.doctor,
    await command(f, r.id, "allergies", "ACCEPT", {
      status: "UNKNOWN",
      notes: "Original legacy note retained; patient-reported reaction requires confirmation",
      entries: [],
    }),
  );
  const p = await owner.patient.findUniqueOrThrow({ where: { id: f.patientId } });
  expect(readPatientHistory(p).sections.allergies.status).toBe("UNKNOWN");
  expect(p.allergies).toContain("requires confirmation");
});
it("keep, reject and defer retain chart values and only terminal decisions resolve fields", async () => {
  const f = await intakeFixture(owner),
    r = await submitIntake(f.portal, {
      ...f.contact,
      data: { phone: "+12085550999", email: "proposal@example.test" },
    }),
    before = await owner.patient.findUniqueOrThrow({ where: { id: f.patientId } });
  await reviewIntake(f.desk, await command(f, r.id, "phone", "DEFER"));
  expect((await source(f, r.id)).pending).toHaveLength(2);
  await reviewIntake(f.desk, await command(f, r.id, "phone", "REJECT"));
  await reviewIntake(f.desk, await command(f, r.id, "email", "KEEP"));
  expect((await source(f, r.id)).status).toBe("COMPLETE");
  expect(await owner.patient.findUnique({ where: { id: f.patientId } })).toEqual(before);
});
it("requires verified contact acceptance, preserves identity and invalidates old portal access", async () => {
  const f = await intakeFixture(owner),
    r = await submitIntake(f.portal, f.contact),
    before = await owner.patient.findUniqueOrThrow({ where: { id: f.patientId } }),
    d = await command(f, r.id, "phone", "ACCEPT", f.contact.data.phone);
  await expect(reviewIntake(f.desk, d)).rejects.toThrow(/Verify the patient/);
  await reviewIntake(f.desk, { ...d, identityVerified: true });
  const p = await owner.patient.findUniqueOrThrow({ where: { id: f.patientId } });
  expect(p.phone).toBe(f.contact.data.phone);
  expect(p.firstName).toBe(before.firstName);
  expect(p.dateOfBirth).toEqual(before.dateOfBirth);
  expect((await source(f, r.id)).reviews[0].identityVerified).toBe(true);
  await expect(resolvePortalSession(f.session)).rejects.toThrow(/verification/);
  expect(
    (await owner.portalAccess.findUniqueOrThrow({ where: { id: f.portal.accessId } }))
      .identityVersion,
  ).toBe(before.demographicsVersion);
});
it("does not let intake update verified identity or select undeclared fields", async () => {
  const f = await intakeFixture(owner);
  await expect(
    submitIntake(f.portal, { ...f.contact, data: { firstName: "Changed identity" } }),
  ).rejects.toThrow();
  const r = await submitIntake(f.portal, f.contact);
  await expect(
    reviewIntake(
      f.doctor,
      await command(f, r.id, "medications", "ACCEPT", { text: "Not a contact field" }),
    ),
  ).rejects.toThrow(/unresolved field/);
});
it("keeps visit reason as reviewed narrative without silently writing an encounter", async () => {
  const f = await intakeFixture(owner),
    r = await submitIntake(f.portal, f.history),
    e = await owner.encounter.findUniqueOrThrow({ where: { id: f.encounterId } });
  await expect(
    reviewIntake(f.doctor, await command(f, r.id, "visitReason", "ACCEPT", "New complaint")),
  ).rejects.toThrow(/Visit reason/);
  await reviewIntake(f.doctor, await command(f, r.id, "visitReason", "KEEP"));
  expect(await owner.encounter.findUnique({ where: { id: f.encounterId } })).toEqual(e);
});
it("returns only generic patient-visible review status and never staff notes or reconciled chart values", async () => {
  const f = await intakeFixture(owner),
    r = await submitIntake(f.portal, f.history);
  await reviewIntake(
    f.doctor,
    await command(f, r.id, "medications", "ACCEPT", { text: "PRIVATE reconciled medication text" }),
  );
  const w = await portalIntakeWorkspace(f.portal);
  expect(w.submissions[0].done).toContain("medications");
  expect(JSON.stringify(w)).not.toContain("private note");
  expect(JSON.stringify(w)).not.toContain("PRIVATE reconciled");
  const raw = await inPortal(f.portal, async (tx) => {
    await intakePortalScope(tx, f.portal);
    return tx.patientIntakeReview.findMany({ where: { practiceId: f.doctor.practiceId } });
  });
  expect(raw).toEqual([]);
});
it("replays exact patient and staff retries while rejecting changed payloads", async () => {
  const f = await intakeFixture(owner),
    r = await submitIntake(f.portal, f.contact);
  expect(await submitIntake(f.portal, f.contact)).toEqual(r);
  await expect(
    submitIntake(f.portal, { ...f.contact, data: { phone: "Changed" } }),
  ).rejects.toThrow(/request key/);
  const d = await command(f, r.id, "phone");
  await reviewIntake(f.desk, d);
  await reviewIntake(f.desk, d);
  expect((await source(f, r.id)).reviews).toHaveLength(1);
  await expect(reviewIntake(f.desk, { ...d, note: "Changed review" })).rejects.toThrow(/Retry key/);
});
it("rejects stale chart/source versions and serializes competing field decisions", async () => {
  const f = await intakeFixture(owner),
    r = await submitIntake(f.portal, f.history),
    a = await command(f, r.id, "medications"),
    p = await owner.patient.findUniqueOrThrow({ where: { id: f.patientId } });
  await updateHistory(f.doctor, f.patientId, p.historyVersion, "medications", {
    text: "Independent staff medication history edit",
  });
  await expect(reviewIntake(f.doctor, a)).rejects.toThrow(/evidence changed/);
  const x = await command(f, r.id, "medications"),
    y = await command(f, r.id, "medications");
  const results = await Promise.allSettled([
    reviewIntake(f.doctor, x),
    reviewIntake(f.technician, y),
  ]);
  expect(results.filter((n) => n.status === "fulfilled")).toHaveLength(1);
});
it("rolls back native chart revisions when intake evidence insertion fails", async () => {
  const f = await intakeFixture(owner),
    r = await submitIntake(f.portal, f.history),
    p = await owner.patient.findUniqueOrThrow({ where: { id: f.patientId } }),
    name = `test_intake_fail_${r.id.slice(-8)}`;
  await owner.$executeRawUnsafe(
    `CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic intake evidence failure'; END $$`,
  );
  try {
    await owner.$executeRawUnsafe(
      `CREATE TRIGGER ${name} BEFORE INSERT ON "PatientIntakeReview" FOR EACH ROW WHEN (NEW."submissionId"='${r.id}') EXECUTE FUNCTION ${name}()`,
    );
    await expect(
      reviewIntake(
        f.doctor,
        await command(f, r.id, "medications", "ACCEPT", { text: "Failed clinical update" }),
      ),
    ).rejects.toThrow(/Synthetic intake evidence failure/);
    expect(await owner.patient.findUnique({ where: { id: f.patientId } })).toEqual(p);
    expect((await source(f, r.id)).reviews).toHaveLength(0);
  } finally {
    await owner.$executeRawUnsafe(`DROP TRIGGER IF EXISTS ${name} ON "PatientIntakeReview"`);
    await owner.$executeRawUnsafe(`DROP FUNCTION ${name}()`);
  }
});
it("enforces adult/session ownership, disabled/expired access, tenant and revoked staff boundaries", async () => {
  const f = await intakeFixture(owner),
    other = await intakeFixture(owner);
  await expect(
    submitIntake({ ...f.portal, patientId: other.patientId }, f.contact),
  ).rejects.toThrow();
  await disablePortalAccess(f.doctor, f.patientId);
  await expect(submitIntake(f.portal, f.contact)).rejects.toThrow(/unavailable/);
  await owner.membership.update({
    where: {
      userId_practiceId: { userId: other.doctor.userId, practiceId: other.doctor.practiceId },
    },
    data: { active: false },
  });
  await expect(intakeInbox(other.doctor, {})).rejects.toThrow(/access changed/);
});
it("guards immutable originals and native revision links against direct database tampering", async () => {
  const f = await intakeFixture(owner),
    r = await submitIntake(f.portal, f.history);
  await expect(
    owner.patientIntakeSubmission.update({ where: { id: r.id }, data: { data: { fake: true } } }),
  ).rejects.toThrow();
  const s = await source(f, r.id);
  await expect(
    inPractice(f.doctor.practiceId, async (tx) => {
      await intakeStaffAccess(tx, f.doctor, "HISTORY");
      await tx.patientIntakeReview.create({
        data: {
          practiceId: f.doctor.practiceId,
          patientId: f.patientId,
          submissionId: r.id,
          version: 1,
          field: "medications",
          decision: "ACCEPT",
          current: { version: s.historyVersion, before: s.history!.medications },
          proposed: f.history.data.medications,
          after: { text: "Forged chart acceptance" },
          note: "Synthetic direct guard test",
          actorId: f.doctor.userId,
          actorName: f.doctor.name,
          operationKey: randomUUID(),
          fingerprint: "x".repeat(64),
        },
      });
    }),
  ).rejects.toThrow(/atomic current history revision|exact attributed history revision/);
});
it("exports originals and reconciliations with source links and no read-time change drift", async () => {
  const f = await intakeFixture(owner),
    r = await submitIntake(f.portal, f.history);
  await reviewIntake(f.doctor, await command(f, r.id, "visitReason"));
  const before = await inPractice(f.doctor.practiceId, (tx) =>
    latestPatientChange(tx, f.doctor.practiceId, f.patientId),
  );
  await intakeWorkspace(f.doctor, f.patientId, r.id);
  await intakeInbox(f.doctor, {});
  expect(
    await inPractice(f.doctor.practiceId, (tx) =>
      latestPatientChange(tx, f.doctor.practiceId, f.patientId),
    ),
  ).toEqual(before);
  const activity = await patientActivity(f.doctor, f.patientId, "reviews");
  expect(
    activity.items.some(
      (i) => i.action === "PATIENT_INTAKE_RECONCILED" && i.href?.includes("/intake?submission="),
    ),
  ).toBe(true);
  const record = await inPractice(f.doctor.practiceId, (tx) =>
    intakeRecordTx(tx, f.doctor, f.patientId),
  );
  expect(record.submissions[0].data).toEqual(f.history.data);
  expect(record.reviews[0].decision).toBe("KEEP");
});

it("checks adulthood inside intake transactions even with an otherwise current cached session", async () => {
  const f = await intakeFixture(owner),
    p = await owner.patient.findUniqueOrThrow({ where: { id: f.patientId } });
  await updatePatientDetails(f.doctor, f.patientId, p.demographicsVersion, {
    ...detailsFromPatient(p),
    dateOfBirth: "2015-01-01",
  });
  const updated = await owner.patient.findUniqueOrThrow({ where: { id: f.patientId } });
  // A forged current identity version must still fail the independent adult boundary.
  await owner.portalAccess.update({
    where: { id: f.portal.accessId },
    data: { identityVersion: updated.demographicsVersion },
  });
  await expect(submitIntake(f.portal, f.contact)).rejects.toThrow(/adult self/);
});
it("rejects expired sessions and same-practice wrong-patient appointment selection", async () => {
  const f = await intakeFixture(owner),
    p = await owner.patient.create({
      data: {
        practiceId: f.doctor.practiceId,
        mrn: randomUUID(),
        firstName: "Synthetic",
        lastName: "Other appointment owner",
        dateOfBirth: new Date("1980-01-01"),
      },
    }),
    apt = await createAppointment(f.doctor, {
      patientId: p.id,
      providerId: f.doctor.userId,
      locationId: f.locationId,
      startsAt: "2030-02-02T16:00:00Z",
      duration: 30,
      reason: "Other patient's private visit reason",
    });
  await expect(
    submitIntake(f.portal, {
      ...f.history,
      appointmentId: apt.id,
      appointmentVersion: apt.version,
    }),
  ).rejects.toThrow(/Visit changed/);
  await owner.portalSession.update({
    where: { id: f.portal.sessionId },
    data: { expiresAt: new Date("2020-01-01") },
  });
  await expect(portalIntakeWorkspace(f.portal)).rejects.toThrow(/unavailable/);
});
it("paginates complete intake counts without leaking clinical counts to registration roles", async () => {
  const f = await intakeFixture(owner);
  for (let i = 0; i < 26; i++)
    await submitIntake(f.portal, { ...f.contact, operationKey: randomUUID() });
  await submitIntake(f.portal, f.history);
  expect((await intakeInbox(f.doctor, {})).total).toBe(27);
  expect((await intakeInbox(f.doctor, { page: "2" })).rows).toHaveLength(2);
  expect((await intakeInbox(f.desk, { kind: "HISTORY" })).total).toBe(26);
  expect((await intakeInbox(f.doctor, { q: "Synthetic Problems", kind: "HISTORY" })).total).toBe(1);
});
it("finishes a questionnaire only after each field has an explicit staff decision", async () => {
  const f = await intakeFixture(owner),
    r = await submitIntake(f.portal, f.history);
  for (const field of Object.keys(f.history.data))
    await reviewIntake(f.doctor, await command(f, r.id, field));
  const s = await source(f, r.id);
  expect(s.status).toBe("COMPLETE");
  expect(s.reviews).toHaveLength(7);
  await expect(reviewIntake(f.doctor, await command(f, r.id, "visitReason"))).rejects.toThrow(
    /unresolved field/,
  );
  expect((await portalIntakeWorkspace(f.portal)).submissions[0].status).toBe("COMPLETE");
});
