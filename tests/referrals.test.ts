import { it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import { unzipSync, strFromU8 } from "fflate";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import { referralFixture } from "./helpers/referral-fixture";
import {
  createReferral,
  mutateReferral,
  referralWorkspace,
  referralInbox,
  referralRecordTx,
} from "../src/lib/referrals/service";
import { downloadReferralPacket } from "../src/lib/referrals/packet";
import {
  createClinicalOrder,
  clinicalOrderWorkspace,
  mutateClinicalOrder,
  orderAccess,
  orderDocumentEvidence,
} from "../src/lib/orders/service";
import { mutateOrderFollow } from "../src/lib/orders/follow-service";
import { storeDocument, documentPath } from "../src/lib/documents";
import { hash } from "../src/lib/accounting/sources";
import { patientActivity, latestPatientChange } from "../src/lib/patient-activity";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
async function fixture() {
  const f = await referralFixture(owner),
    r = await createReferral(f.doctor, f.referralInput);
  return { ...f, id: r.id };
}
type F = Awaited<ReturnType<typeof fixture>>;
async function state(f: F) {
  return (await referralWorkspace(f.doctor, f.patientId, { referral: f.id })).selected!;
}
async function cmd(f: F) {
  const s = await state(f);
  return {
    patientId: f.patientId,
    referralId: f.id,
    version: s.version,
    basisFingerprint: s.basisFingerprint,
    ...f.review(),
  };
}
async function packet(f: F, docs: string[] = [], exams: string[] = []) {
  await mutateReferral(f.technician, "PACKET_PREPARED", {
    ...(await cmd(f)),
    documentIds: docs,
    encounterIds: exams,
  });
  return (await state(f)).lastPacket!;
}
async function dispatch(f: F, extra: Record<string, unknown> = {}) {
  return {
    ...(await cmd(f)),
    packetId: (await state(f)).lastPacket!.id,
    channel: "FAX",
    occurredAt: new Date(Date.now() - 60000).toISOString(),
    recipient: "Synthetic specialist office",
    reference: "Synthetic confirmed manual fax log",
    confirmed: true,
    ...extra,
  };
}
async function response(f: F, extra: Record<string, unknown> = {}) {
  const s = await state(f);
  await mutateClinicalOrder(f.technician, "RESULT_ADDED", {
    patientId: f.patientId,
    orderId: s.referral.orderId,
    version: s.source.order.version,
    basisFingerprint: s.source.basisFingerprint,
    title: "Synthetic outside consultation response",
    text: "Original outside findings and recommendations",
    sourceLabel: "Synthetic outside specialist",
    observedOn: "",
    documentId: "",
    documentBasis: "",
    ...f.review(),
    ...extra,
  });
}
async function followCmd(f: F) {
  const s = await state(f);
  return {
    patientId: f.patientId,
    orderId: s.referral.orderId,
    orderVersion: s.source.order.version,
    followVersion: s.follow.version,
    basisFingerprint: s.follow.basisFingerprint,
    ...f.review(),
  };
}
async function complete(f: F, extra: Record<string, unknown> = {}) {
  await response(f);
  await mutateOrderFollow(f.doctor, "REVIEW", {
    ...(await followCmd(f)),
    note: "Clinician reviewed current outside response and plan",
    resultsComplete: true,
    notification: "NOT_REQUIRED",
    notificationReason: "Synthetic clinician decision",
    ownerId: f.doctor.userId,
    dueOn: "",
    taskMode: "NONE",
    taskId: "",
    taskVersion: 0,
    taskTitle: "",
    taskNote: "",
    taskDueOn: "",
    ...extra,
  });
}
async function document(f: F, clean = true) {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const d = await storeDocument(
    f.doctor,
    f.patientId,
    new File([new Uint8Array(await pdf.save())], "Synthetic clinical report.pdf", {
      type: "application/pdf",
    }),
  );
  return clean ? owner.document.update({ where: { id: d.id }, data: { status: "CLEAN" } }) : d;
}
it("creates referral and original clinician order atomically without packet, dispatch or fabricated response", async () => {
  const f = await fixture(),
    s = await state(f);
  expect(s.stage).toBe("NEEDS_PACKET");
  expect(s.source.order.data).toMatchObject({
    catalog: { kind: "REFERRAL" },
    encounter: { id: f.encounterId },
    destination: f.referralInput.destination.name,
  });
  expect(s.events.map((e) => e.kind)).toEqual(["CREATED"]);
  expect(s.packets).toHaveLength(0);
  expect(s.source.results).toHaveLength(0);
  expect(s.follow.events).toHaveLength(0);
});
it("requires referral definitions and rejects standalone untracked referral orders", async () => {
  const f = await referralFixture(owner);
  await expect(
    createReferral(f.doctor, { ...f.referralInput, catalogVersionId: f.catalogId }),
  ).rejects.toThrow(/referral workflow/);
  await expect(
    createClinicalOrder(f.doctor, {
      ...f.input,
      catalogVersionId: f.referralCatalogId,
      destination: "Synthetic specialist",
    }),
  ).rejects.toThrow(/referral workflow/);
  expect(await owner.clinicalReferral.count({ where: { practiceId: f.doctor.practiceId } })).toBe(
    0,
  );
});
it("prepares a cover-only packet without marking dispatch or changing signed sources", async () => {
  const f = await fixture(),
    before = await owner.encounter.findUniqueOrThrow({ where: { id: f.encounterId } }),
    p = await packet(f),
    files = unzipSync(new Uint8Array(await downloadReferralPacket(f.technician, f.id, p.id)));
  expect(Object.keys(files).sort()).toEqual(["cover.pdf", "manifest.json"]);
  expect((await PDFDocument.load(files["cover.pdf"])).getPageCount()).toBeGreaterThan(0);
  expect((await state(f)).stage).toBe("READY_TO_SEND");
  expect((await state(f)).dispatches).toHaveLength(0);
  expect(await owner.encounter.findUniqueOrThrow({ where: { id: f.encounterId } })).toEqual(before);
});
it("includes only explicitly selected clinical documents and exact original signed PDF bytes", async () => {
  const f = await fixture(),
    d = await document(f),
    other = await document(f),
    p = await packet(f, [d.id], [f.encounterId]),
    files = unzipSync(new Uint8Array(await downloadReferralPacket(f.doctor, f.id, p.id))),
    manifest = JSON.parse(strFromU8(files["manifest.json"])),
    e = await owner.encounter.findUniqueOrThrow({ where: { id: f.encounterId } });
  expect(manifest.documents.map((n: { id: string }) => n.id)).toEqual([d.id]);
  expect(Object.keys(files).some((n) => n.includes(other.id))).toBe(false);
  expect(Buffer.from(files[`signed-exams/${e.id}.pdf`])).toEqual(Buffer.from(e.signedPdf!));
  expect(manifest.destination.name).toBe(f.referralInput.destination.name);
  expect(manifest.patient.id).toBe(f.patientId);
  expect(Object.keys(files)).toHaveLength(4);
});
it("rejects quarantined, rejected, foreign and same-practice wrong-patient document selection", async () => {
  const f = await fixture(),
    foreign = await fixture(),
    q = await document(f, false),
    fd = await document(foreign),
    patient = await owner.patient.create({
      data: {
        practiceId: f.doctor.practiceId,
        mrn: randomUUID(),
        firstName: "Synthetic",
        lastName: "Other",
        dateOfBirth: new Date("1980-01-01"),
      },
    }),
    same = await document({ ...f, patientId: patient.id });
  for (const id of [q.id, fd.id, same.id])
    await expect(packet(f, [id])).rejects.toThrow(/belonging to this patient/);
  await owner.document.update({ where: { id: q.id }, data: { status: "REJECTED" } });
  await expect(packet(f, [q.id])).rejects.toThrow(/belonging to this patient/);
  expect((await state(f)).packets).toHaveLength(0);
});
it("rejects draft/foreign exam selections and duplicate attachments", async () => {
  const f = await fixture(),
    foreign = await fixture(),
    { startEncounter } = await import("../src/lib/services"),
    draft = await startEncounter(f.doctor, { patientId: f.patientId, template: "COMPREHENSIVE" });
  for (const id of [draft.id, foreign.encounterId])
    await expect(packet(f, [], [id])).rejects.toThrow(/original signed exams/);
  const d = await document(f);
  await expect(packet(f, [d.id, d.id])).rejects.toThrow(/unique/);
});
it("enforces uncompressed size and source-byte integrity before storing packets", async () => {
  const f = await fixture(),
    d = await document(f);
  await owner.document.update({ where: { id: d.id }, data: { size: 26 * 1024 * 1024 } });
  await expect(packet(f, [d.id])).rejects.toThrow(/25 MB/);
  await owner.document.update({ where: { id: d.id }, data: { size: d.size } });
  await writeFile(documentPath(d.storageKey), "Synthetic tampered bytes");
  await expect(packet(f, [d.id])).rejects.toThrow(/integrity/);
  expect((await state(f)).packets).toHaveLength(0);
});
it("requires a new packet when selected metadata changes and retains the original packet evidence", async () => {
  const f = await fixture(),
    d = await document(f),
    p = await packet(f, [d.id]);
  await owner.document.update({
    where: { id: d.id },
    data: { name: "Corrected synthetic file name.pdf" },
  });
  expect((await state(f)).packetCurrent).toBe(false);
  await expect(downloadReferralPacket(f.doctor, f.id, p.id)).rejects.toThrow(/sources changed/);
  await expect(
    mutateReferral(f.technician, "DISPATCH_RECORDED", await dispatch(f)),
  ).rejects.toThrow(/current packet/);
  expect((await state(f)).packets[0].manifest).toMatchObject({ documents: [{ name: d.name }] });
});
it("keeps missing outside responses visible after actual manual dispatch", async () => {
  const f = await fixture();
  await packet(f);
  await mutateReferral(f.technician, "DISPATCH_RECORDED", await dispatch(f));
  const s = await state(f);
  expect(s.stage).toBe("AWAITING_RESPONSE");
  expect(s.source.results).toHaveLength(0);
  expect((await referralInbox(f.doctor, { stage: "AWAITING_RESPONSE" })).total).toBe(1);
});
it("requires an actual nonfuture confirmed dispatch and this referral's latest packet", async () => {
  const f = await fixture(),
    other = await fixture();
  await packet(f);
  const p = await packet(other);
  for (const patch of [
    { occurredAt: "2099-01-01T00:00:00Z" },
    { confirmed: false },
    { packetId: p.id },
  ])
    await expect(
      mutateReferral(f.technician, "DISPATCH_RECORDED", await dispatch(f, patch)),
    ).rejects.toThrow();
  expect((await state(f)).dispatches).toHaveLength(0);
});
it("corrects dispatch attribution without deleting original evidence and restricts correction to clinicians", async () => {
  const f = await fixture();
  await packet(f);
  await mutateReferral(f.technician, "DISPATCH_RECORDED", await dispatch(f));
  const e = (await state(f)).dispatches[0],
    input = { ...(await cmd(f)), dispatchId: e.id, note: "Synthetic wrong fax reference entered" };
  await expect(mutateReferral(f.technician, "DISPATCH_VOIDED", input)).rejects.toThrow(/role/);
  await mutateReferral(f.doctor, "DISPATCH_VOIDED", input);
  const s = await state(f);
  expect(s.stage).toBe("READY_TO_SEND");
  expect(s.events.find((n) => n.id === e.id)).toEqual(e);
  expect(s.voided).toContain(e.id);
});
it("does not close missing responses or an unacknowledged outside receipt", async () => {
  const f = await fixture();
  for (let i = 0; i < 2; i++) {
    await expect(
      mutateReferral(f.doctor, "CLOSED", {
        ...(await cmd(f)),
        mode: "COMPLETED",
        note: "Synthetic attempted closure",
      }),
    ).rejects.toThrow(/Closure requires/);
    if (!i) await response(f);
  }
  expect((await state(f)).stage).toBe("NEEDS_REVIEW");
});
it("requires explicit clinician closure after review and follow-through are complete", async () => {
  const f = await fixture();
  await complete(f);
  expect((await state(f)).stage).toBe("READY_TO_CLOSE");
  expect((await referralInbox(f.doctor, {})).total).toBe(1);
  await mutateReferral(f.doctor, "CLOSED", {
    ...(await cmd(f)),
    mode: "COMPLETED",
    note: "Current response and follow-through reviewed; referral completed",
  });
  expect((await state(f)).stage).toBe("CLOSED");
  expect((await referralInbox(f.doctor, {})).total).toBe(0);
  expect((await referralInbox(f.doctor, { stage: "CLOSED" })).total).toBe(1);
});
it("keeps required communication outstanding before referral completion", async () => {
  const f = await fixture();
  await complete(f, { notification: "REQUIRED", notificationReason: "", dueOn: "2030-01-01" });
  expect((await state(f)).stage).toBe("FOLLOW_UP");
  await expect(
    mutateReferral(f.doctor, "CLOSED", {
      ...(await cmd(f)),
      mode: "COMPLETED",
      note: "Synthetic premature closure",
    }),
  ).rejects.toThrow(/Closure requires/);
});
it("supports explicit clinician exceptions for missing responses and attributed reopening", async () => {
  const f = await fixture();
  await mutateOrderFollow(f.doctor, "EXCEPTION", {
    ...(await followCmd(f)),
    code: "MISSING_RESULTS",
    note: "Synthetic outside response could not be obtained",
  });
  await mutateReferral(f.doctor, "CLOSED", {
    ...(await cmd(f)),
    mode: "EXCEPTION",
    note: "Close request with documented unresolved outside response",
  });
  expect((await state(f)).stage).toBe("CLOSED");
  await mutateReferral(f.doctor, "REOPENED", {
    ...(await cmd(f)),
    note: "Track another outside response attempt",
  });
  expect((await state(f)).stage).toBe("READY_TO_CLOSE");
  expect((await state(f)).events.some((e) => e.kind === "CLOSED")).toBe(true);
});
it("new responses invalidate historical review and closure without rewriting either", async () => {
  const f = await fixture();
  await complete(f);
  await mutateReferral(f.doctor, "CLOSED", {
    ...(await cmd(f)),
    mode: "COMPLETED",
    note: "Synthetic completed referral",
  });
  await response(f, { title: "Additional outside record" });
  const s = await state(f);
  expect(s.stage).toBe("NEEDS_REVIEW");
  expect(s.closedCurrent).toBe(false);
  expect(s.closed!.kind).toBe("CLOSED");
  expect(s.follow.lastReview).not.toBeNull();
});
it("replays retries and rejects changed request keys and competing edits", async () => {
  const f = await referralFixture(owner),
    r = await createReferral(f.doctor, f.referralInput);
  expect(await createReferral(f.doctor, f.referralInput)).toEqual(r);
  await expect(
    createReferral(f.doctor, { ...f.referralInput, requestedRecords: "Changed request" }),
  ).rejects.toThrow(/Retry key/);
  const g = { ...f, id: r.id },
    a = { ...(await cmd(g)), documentIds: [], encounterIds: [] },
    b = { ...(await cmd(g)), documentIds: [], encounterIds: [] };
  const results = await Promise.allSettled([
    mutateReferral(f.technician, "PACKET_PREPARED", a),
    mutateReferral(f.technician, "PACKET_PREPARED", b),
  ]);
  expect(results.filter((n) => n.status === "fulfilled")).toHaveLength(1);
  const fulfilled = results[0].status === "fulfilled" ? a : b;
  await mutateReferral(f.technician, "PACKET_PREPARED", fulfilled);
  expect((await state(g)).packets).toHaveLength(1);
});
it("rejects stale referral and order-action reviews after newer clinical or dispatch evidence", async () => {
  const f = await fixture(),
    old = await cmd(f),
    s = await state(f);
  await packet(f);
  await expect(
    mutateReferral(f.doctor, "REOPENED", { ...old, note: "Stale reopening review" }),
  ).rejects.toThrow(/evidence changed/);
  await expect(
    mutateClinicalOrder(f.doctor, "CANCELLED", {
      patientId: f.patientId,
      orderId: s.referral.orderId,
      version: s.source.order.version,
      basisFingerprint: s.source.basisFingerprint,
      ...f.review(),
    }),
  ).rejects.toThrow(/evidence changed/);
});
it("enforces clinical, tenant, revoked and portal boundaries", async () => {
  const f = await fixture(),
    other = await fixture();
  await expect(createReferral(f.technician, f.referralInput)).rejects.toThrow(/role/);
  await expect(referralInbox(f.desk, {})).rejects.toThrow(/role/);
  await expect(referralWorkspace(other.doctor, f.patientId, { referral: f.id })).rejects.toThrow();
  await packet(f);
  const p = (await state(f)).lastPacket!;
  await expect(downloadReferralPacket(other.doctor, f.id, p.id)).rejects.toThrow(/not found/);
  const rows = await inPractice(f.doctor.practiceId, async (tx) => {
    await orderAccess(tx, f.doctor);
    await tx.$executeRaw`SELECT set_config('app.portal_patient_id',${f.patientId},true)`;
    return tx.clinicalReferral.findMany({ where: { practiceId: f.doctor.practiceId } });
  });
  expect(rows).toEqual([]);
  await owner.membership.update({
    where: { userId_practiceId: { userId: f.doctor.userId, practiceId: f.doctor.practiceId } },
    data: { active: false },
  });
  await expect(referralInbox(f.doctor, {})).rejects.toThrow(/access changed/);
});
it("retains cancelled referral evidence and blocks subsequent packets and dispatch", async () => {
  const f = await fixture(),
    p = await packet(f),
    s = await state(f);
  await mutateClinicalOrder(f.doctor, "CANCELLED", {
    patientId: f.patientId,
    orderId: s.referral.orderId,
    version: s.source.order.version,
    basisFingerprint: s.source.basisFingerprint,
    ...f.review(),
  });
  expect((await state(f)).stage).toBe("CANCELLED");
  await expect(packet(f)).rejects.toThrow(/Cancelled/);
  await expect(downloadReferralPacket(f.doctor, f.id, p.id)).rejects.toThrow(/Cancelled/);
});
it("protects immutable destination, event and packet evidence at the database boundary", async () => {
  const f = await fixture(),
    p = await packet(f),
    s = await state(f);
  await expect(
    owner.clinicalReferral.update({ where: { id: f.id }, data: { data: { fake: true } } }),
  ).rejects.toThrow();
  await expect(
    owner.clinicalReferralEvent.update({
      where: { id: s.events[0].id },
      data: { reason: "Rewrite" },
    }),
  ).rejects.toThrow();
  await expect(
    owner.clinicalReferralPacket.update({ where: { id: p.id }, data: { sha256: "fake" } }),
  ).rejects.toThrow();
});
it("exports full referral metadata/history and keeps reads separate from clinical change stamps", async () => {
  const f = await fixture();
  await packet(f);
  const before = await inPractice(f.doctor.practiceId, (tx) =>
    latestPatientChange(tx, f.doctor.practiceId, f.patientId),
  );
  const p = (await state(f)).lastPacket!;
  await downloadReferralPacket(f.technician, f.id, p.id);
  await referralInbox(f.doctor, {});
  const after = await inPractice(f.doctor.practiceId, (tx) =>
    latestPatientChange(tx, f.doctor.practiceId, f.patientId),
  );
  expect(after).toEqual(before);
  const activity = await patientActivity(f.doctor, f.patientId, "changes");
  expect(
    activity.items.some(
      (i) =>
        i.action === "CLINICAL_REFERRAL_PACKET_PREPARED" &&
        i.href?.includes("/referrals?referral="),
    ),
  ).toBe(true);
  const record = await inPractice(f.doctor.practiceId, (tx) =>
    referralRecordTx(tx, f.doctor, f.patientId),
  );
  expect(record.referrals).toHaveLength(1);
  expect(record.events.map((e) => e.kind)).toEqual(["CREATED", "PACKET_PREPARED"]);
  expect(record.packets[0].sha256).toBe(p.sha256);
  expect(record.packets[0]).not.toHaveProperty("bytes");
});

it("rejects same-practice wrong-patient exam context before any referral is committed", async () => {
  const f = await referralFixture(owner),
    p = await owner.patient.create({
      data: {
        practiceId: f.doctor.practiceId,
        mrn: randomUUID(),
        firstName: "Synthetic",
        lastName: "Other referral patient",
        dateOfBirth: new Date("1980-01-01"),
      },
    }),
    { startEncounter } = await import("../src/lib/services"),
    e = await startEncounter(f.doctor, { patientId: p.id, template: "COMPREHENSIVE" });
  await expect(
    createReferral(f.doctor, {
      ...f.referralInput,
      encounterId: e.id,
      encounterVersion: e.version,
    }),
  ).rejects.toThrow(/Encounter must belong/);
  expect(await owner.clinicalReferral.count({ where: { practiceId: f.doctor.practiceId } })).toBe(
    0,
  );
});
it("invalidates outgoing packets after patient identity corrections without rewriting the original manifest", async () => {
  const f = await fixture(),
    p = await packet(f),
    patient = await owner.patient.findUniqueOrThrow({ where: { id: f.patientId } }),
    { detailsFromPatient } = await import("../src/lib/patient-details"),
    { updatePatientDetails } = await import("../src/lib/services");
  await updatePatientDetails(f.doctor, f.patientId, patient.demographicsVersion, {
    ...detailsFromPatient(patient),
    lastName: "Corrected synthetic name",
  });
  expect((await state(f)).packetCurrent).toBe(false);
  await expect(downloadReferralPacket(f.doctor, f.id, p.id)).rejects.toThrow(/sources changed/);
  expect(p.manifest).toMatchObject({ patient: { lastName: patient.lastName } });
});
it("paginates complete referral inbox counts and filters by name, destination and owner", async () => {
  const f = await fixture();
  for (let i = 0; i < 25; i++)
    await createReferral(f.doctor, { ...f.referralInput, ...f.review() });
  expect((await referralInbox(f.doctor, {})).total).toBe(26);
  expect((await referralInbox(f.doctor, { page: "2" })).rows).toHaveLength(1);
  expect((await referralInbox(f.doctor, { q: "Synthetic Problems specialist" })).total).toBe(26);
  expect((await referralInbox(f.technician, { scope: "MINE" })).total).toBe(0);
  await mutateOrderFollow(f.doctor, "ASSIGN", {
    ...(await followCmd(f)),
    ownerId: f.technician.userId,
    dueOn: "2020-01-01",
    note: "Synthetic overdue outside response owner",
  });
  expect((await referralInbox(f.technician, { scope: "MINE", overdue: "yes" })).total).toBe(1);
});
it("enforces closure and stale-dispatch decisions even for direct database inserts", async () => {
  const f = await fixture(),
    p = await packet(f),
    s = await state(f);
  await expect(
    inPractice(f.doctor.practiceId, async (tx) => {
      await orderAccess(tx, f.doctor);
      await tx.clinicalReferralEvent.create({
        data: {
          practiceId: f.doctor.practiceId,
          patientId: f.patientId,
          referralId: f.id,
          version: s.version + 1,
          orderVersion: s.source.order.version,
          followVersion: s.follow.version,
          kind: "CLOSED",
          source: s.proof,
          data: { mode: "COMPLETED", note: "Forged completion without any response" },
          reason: "Synthetic direct guard test",
          actorId: f.doctor.userId,
          actorName: f.doctor.name,
          operationKey: randomUUID(),
          fingerprint: "x".repeat(64),
        },
      });
    }),
  ).rejects.toThrow(/current complete clinician review/);
  const patient = await owner.patient.findUniqueOrThrow({ where: { id: f.patientId } }),
    { detailsFromPatient } = await import("../src/lib/patient-details"),
    { updatePatientDetails } = await import("../src/lib/services");
  await updatePatientDetails(f.doctor, f.patientId, patient.demographicsVersion, {
    ...detailsFromPatient(patient),
    lastName: "Changed packet patient",
  });
  const current = await state(f);
  await expect(
    inPractice(f.doctor.practiceId, async (tx) => {
      await orderAccess(tx, f.technician);
      await tx.clinicalReferralEvent.create({
        data: {
          practiceId: f.doctor.practiceId,
          patientId: f.patientId,
          referralId: f.id,
          version: current.version + 1,
          orderVersion: current.source.order.version,
          followVersion: current.follow.version,
          kind: "DISPATCH_RECORDED",
          source: current.proof,
          data: {
            packetId: p.id,
            channel: "FAX",
            occurredAt: new Date(Date.now() - 60000).toISOString(),
            recipient: "Synthetic specialist",
            reference: "Forged stale dispatch",
            confirmed: true,
          },
          reason: "Synthetic direct stale source test",
          actorId: f.technician.userId,
          actorName: f.technician.name,
          operationKey: randomUUID(),
          fingerprint: "y".repeat(64),
        },
      });
    }),
  ).rejects.toThrow(/latest packet and current patient/);
});
it("keeps database and application closure state aligned and rejects direct changes without reopening", async () => {
  const f = await fixture();
  await complete(f);
  await mutateReferral(f.doctor, "CLOSED", {
    ...(await cmd(f)),
    mode: "COMPLETED",
    note: "Synthetic complete referral closure",
  });
  const result = await inPractice(f.doctor.practiceId, async (tx) => {
    await orderAccess(tx, f.doctor);
    return tx.$queryRaw<
      { closed: boolean }[]
    >`SELECT referral_closed_current(${f.doctor.practiceId},${f.id}) AS closed`;
  });
  expect(result[0].closed).toBe(true);
  const s = await state(f);
  await expect(
    inPractice(f.doctor.practiceId, async (tx) => {
      await orderAccess(tx, f.doctor);
      await tx.clinicalReferralEvent.create({
        data: {
          practiceId: f.doctor.practiceId,
          patientId: f.patientId,
          referralId: f.id,
          version: s.version + 1,
          orderVersion: s.source.order.version,
          followVersion: s.follow.version,
          kind: "PACKET_PREPARED",
          source: s.proof,
          data: { packetId: "fake" },
          reason: "Synthetic direct closed guard",
          actorId: f.doctor.userId,
          actorName: f.doctor.name,
          operationKey: randomUUID(),
          fingerprint: "z".repeat(64),
        },
      });
    }),
  ).rejects.toThrow(/Reopen closed/);
});
it("rolls back the original order when referral creation evidence fails", async () => {
  const f = await referralFixture(owner),
    name = `test_ref_fail_${f.patientId.slice(-8)}`;
  await owner.$executeRawUnsafe(
    `CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic referral evidence failure'; END $$`,
  );
  try {
    await owner.$executeRawUnsafe(
      `CREATE TRIGGER ${name} BEFORE INSERT ON "ClinicalReferralEvent" FOR EACH ROW WHEN (NEW."patientId"='${f.patientId}') EXECUTE FUNCTION ${name}()`,
    );
    await expect(createReferral(f.doctor, f.referralInput)).rejects.toThrow(
      /Synthetic referral evidence failure/,
    );
    expect(await owner.clinicalReferral.count({ where: { practiceId: f.doctor.practiceId } })).toBe(
      0,
    );
    expect(await owner.clinicalOrder.count({ where: { practiceId: f.doctor.practiceId } })).toBe(0);
  } finally {
    await owner.$executeRawUnsafe(`DROP TRIGGER IF EXISTS ${name} ON "ClinicalReferralEvent"`);
    await owner.$executeRawUnsafe(`DROP FUNCTION ${name}()`);
  }
});

it("keeps clinician closure overdue until explicit referral closure even when clinical follow-through is complete", async () => {
  const f = await fixture();
  await complete(f, { dueOn: "2020-01-01" });
  expect((await state(f)).stage).toBe("READY_TO_CLOSE");
  expect((await state(f)).overdue).toBe(true);
  expect((await referralInbox(f.doctor, { overdue: "yes" })).total).toBe(1);
  await mutateReferral(f.doctor, "CLOSED", {
    ...(await cmd(f)),
    mode: "COMPLETED",
    note: "Explicitly close overdue tracking after review",
  });
  expect((await referralInbox(f.doctor, { overdue: "yes" })).total).toBe(0);
});
it("preserves signed exam addenda alongside the original PDF and invalidates earlier packets after an addendum", async () => {
  const f = await fixture(),
    original = await owner.encounter.findUniqueOrThrow({ where: { id: f.encounterId } }),
    old = await packet(f, [], [f.encounterId]),
    { addAddendum } = await import("../src/lib/services");
  await addAddendum(
    f.doctor,
    f.encounterId,
    "Synthetic retained addendum — original optical values remain signed; α stays in JSON.",
  );
  expect((await state(f)).packetCurrent).toBe(false);
  await expect(downloadReferralPacket(f.doctor, f.id, old.id)).rejects.toThrow(
    /sources changed|addenda changed/,
  );
  const p = await packet(f, [], [f.encounterId]),
    files = unzipSync(new Uint8Array(await downloadReferralPacket(f.doctor, f.id, p.id))),
    manifest = JSON.parse(strFromU8(files["manifest.json"]));
  expect(Buffer.from(files[`signed-exams/${f.encounterId}.pdf`])).toEqual(
    Buffer.from(original.signedPdf!),
  );
  expect(manifest.encounters[0].addenda).toHaveLength(1);
  expect(strFromU8(files[`signed-exams/${f.encounterId}-addenda.json`])).toContain(
    "α stays in JSON",
  );
  expect(
    (await PDFDocument.load(files[`signed-exams/${f.encounterId}-addenda.pdf`])).getPageCount(),
  ).toBeGreaterThan(0);
});
