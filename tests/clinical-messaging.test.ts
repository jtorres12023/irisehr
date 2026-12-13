import { it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import { intakeFixture } from "./helpers/intake-fixture";
import {
  patientConversations,
  sendPatientMessage,
  saveMessagingPolicy,
  messagingSettings,
  conversationWorkspace,
  changeConversation,
  conversationInbox,
  clinicalConversationRecordTx,
  messagingAccess,
} from "../src/lib/clinical-messaging/service";
import { demoPolicy } from "../src/lib/clinical-messaging/contract";
import { inPortal, disablePortalAccess } from "../src/lib/portal/auth";
import { intakePortalScope } from "../src/lib/intake/service";
import { patientActivity, latestPatientChange } from "../src/lib/patient-activity";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
type F = Awaited<ReturnType<typeof intakeFixture>>;
async function fixture(enabled = true) {
  const f = await intakeFixture(owner);
  await owner.membership.updateMany({
    where: { practiceId: f.doctor.practiceId, userId: f.doctor.userId },
    data: { roles: ["ADMIN", "OPTOMETRIST"] },
  });
  f.doctor.roles = ["ADMIN", "OPTOMETRIST"];
  await policy(f, enabled);
  return f;
}
async function policy(f: F, enabled: boolean) {
  const rows = await messagingSettings(f.doctor);
  return saveMessagingPolicy(f.doctor, {
    operationKey: randomUUID(),
    version: rows[0]?.version ?? 0,
    enabled,
    responseExpectation: "Synthetic clinic aims to reply within two clinic business days.",
    urgentGuidance: demoPolicy.urgentGuidance,
    reason: "Private policy change reason never shown to patients",
    reviewed: true,
  });
}
async function patientInput(
  f: F,
  id = "",
  body = "Original patient question with preserved text\nSecond line.",
) {
  const w = await patientConversations(f.portal, id || undefined);
  return {
    operationKey: randomUUID(),
    conversationId: id,
    publicVersion: w.selected?.publicVersion ?? 0,
    subject: w.selected?.subject ?? "Synthetic clinical question",
    topic: w.selected?.topic ?? "FOLLOW_UP",
    body,
    policyId: w.policy!.id,
    policyFingerprint: w.policyFingerprint,
    selfAttested: true,
  };
}
async function staffInput(
  f: F,
  id: string,
  kind = "NOTE",
  body = "Private clinical coordination note",
) {
  const w = await conversationWorkspace(f.doctor, f.patientId, id);
  return {
    operationKey: randomUUID(),
    patientId: f.patientId,
    conversationId: id,
    version: w.selected!.latest.version,
    basisFingerprint: w.selected!.basisFingerprint,
    kind,
    body,
    ownerId: "",
    team: "OPTOMETRISTS",
    dueOn: "",
    reviewed: true,
  };
}
async function open(f: F) {
  return (await sendPatientMessage(f.portal, await patientInput(f))).id;
}
it("starts disabled until the clinic adopts guidance, preserving versioned private administration evidence", async () => {
  const f = await intakeFixture(owner);
  expect((await patientConversations(f.portal)).policy).toBeNull();
  await expect(
    sendPatientMessage(f.portal, {
      operationKey: randomUUID(),
      conversationId: "",
      publicVersion: 0,
      subject: "A question",
      topic: "GENERAL",
      body: "My question",
      policyId: "none",
      policyFingerprint: "0".repeat(64),
      selfAttested: true,
    }),
  ).rejects.toThrow("unavailable");
});
it("retains original patient messages and exact guidance without changing clinical findings or publishing documents", async () => {
  const f = await fixture(),
    before = await owner.encounter.findUniqueOrThrow({ where: { id: f.encounterId } }),
    d = await patientInput(f),
    id = (await sendPatientMessage(f.portal, d)).id,
    w = await patientConversations(f.portal, id);
  expect(w.messages[0]).toMatchObject({
    body: d.body,
    sender: "PATIENT",
    policySnapshot: {
      responseExpectation: "Synthetic clinic aims to reply within two clinic business days.",
    },
  });
  expect(w.selected).toMatchObject({ status: "NEEDS_REVIEW", publicVersion: 1 });
  expect(JSON.stringify(w)).not.toContain("Private policy change reason");
  expect(await owner.encounter.findUniqueOrThrow({ where: { id: f.encounterId } })).toEqual(before);
  expect(await owner.clinicalDocumentPublication.count({ where: { patientId: f.patientId } })).toBe(
    0,
  );
  expect(await owner.workTask.count({ where: { patientId: f.patientId } })).toBe(0);
});
it("keeps private notes, route identities, dates and revisions outside patient projections", async () => {
  const f = await fixture(),
    id = await open(f),
    before = await patientConversations(f.portal, id);
  await changeConversation(f.technician, await staffInput(f, id));
  await changeConversation(f.technician, {
    ...(await staffInput(f, id, "ROUTE", "Private routing reason")),
    ownerId: f.technician.userId,
    team: "TECHNICIANS",
    dueOn: "2020-01-01",
  });
  const after = await patientConversations(f.portal, id);
  expect(after).toEqual(before);
  expect(JSON.stringify(after)).not.toContain(f.technician.userId);
  expect(JSON.stringify(after)).not.toContain("Private clinical coordination");
  const inbox = await conversationInbox(f.technician);
  expect(inbox.counts).toMatchObject({ open: 1, unanswered: 1, unassigned: 0, overdue: 1 });
});
it("restricts patient-visible replies and resolution to optometrists while technicians can coordinate", async () => {
  const f = await fixture(),
    id = await open(f);
  await expect(
    changeConversation(f.technician, await staffInput(f, id, "REPLY", "Patient-visible reply")),
  ).rejects.toThrow("role");
  await expect(
    changeConversation(f.technician, await staffInput(f, id, "RESOLVE", "Private resolution")),
  ).rejects.toThrow("role");
  await changeConversation(f.technician, await staffInput(f, id, "NOTE"));
  expect(
    (await conversationWorkspace(f.technician, f.patientId, id)).selected!.events,
  ).toHaveLength(2);
});
it("cannot resolve an unanswered message, and private notes cannot count as a patient reply", async () => {
  const f = await fixture(),
    id = await open(f);
  await changeConversation(f.technician, await staffInput(f, id));
  await expect(
    changeConversation(
      f.doctor,
      await staffInput(f, id, "RESOLVE", "Attempt to close unanswered message"),
    ),
  ).rejects.toThrow("Reply to the latest");
  expect((await patientConversations(f.portal, id)).selected!.status).toBe("NEEDS_REVIEW");
});
it("publishes explicit replies, resolves and reopens on a new patient message without editing earlier content", async () => {
  const f = await fixture(),
    id = await open(f);
  await changeConversation(
    f.doctor,
    await staffInput(f, id, "REPLY", "Approved patient-facing response"),
  );
  expect((await patientConversations(f.portal, id)).selected!.status).toBe("WAITING_PATIENT");
  await changeConversation(
    f.doctor,
    await staffInput(f, id, "RESOLVE", "Private explicit resolution reason"),
  );
  const closed = await patientConversations(f.portal, id);
  expect(closed.selected!.status).toBe("RESOLVED");
  expect(JSON.stringify(closed)).not.toContain("Private explicit resolution");
  expect((await conversationInbox(f.doctor)).counts.open).toBe(0);
  await sendPatientMessage(
    f.portal,
    await patientInput(f, id, "An additional non-urgent question"),
  );
  const reopened = await patientConversations(f.portal, id);
  expect(reopened.selected!.status).toBe("NEEDS_REVIEW");
  expect(reopened.messages.map((m) => m.body)).toEqual([
    "Original patient question with preserved text\nSecond line.",
    "Approved patient-facing response",
    "An additional non-urgent question",
  ]);
});
it("requires explicit reopening before staff reply to a resolved conversation", async () => {
  const f = await fixture(),
    id = await open(f);
  await changeConversation(f.doctor, await staffInput(f, id, "REPLY", "Approved reply"));
  await changeConversation(f.doctor, await staffInput(f, id, "RESOLVE", "Resolved after reply"));
  await expect(
    changeConversation(f.doctor, await staffInput(f, id, "REPLY", "An unsolicited new reply")),
  ).rejects.toThrow("Reopen before replying");
  await changeConversation(
    f.technician,
    await staffInput(f, id, "REOPEN", "More clinical review needed"),
  );
  expect((await patientConversations(f.portal, id)).selected!.status).toBe("NEEDS_REVIEW");
});
it("replays unchanged patient and staff operations and rejects changed nonce payloads", async () => {
  const f = await fixture(),
    d = await patientInput(f),
    r = await sendPatientMessage(f.portal, d);
  expect(await sendPatientMessage(f.portal, d)).toEqual(r);
  await expect(sendPatientMessage(f.portal, { ...d, body: "Changed content" })).rejects.toThrow(
    "request key",
  );
  const s = await staffInput(f, r.id, "REPLY", "Approved clinical reply"),
    reply = await changeConversation(f.doctor, s);
  expect(await changeConversation(f.doctor, s)).toEqual(reply);
  await expect(changeConversation(f.doctor, { ...s, body: "Changed reply" })).rejects.toThrow(
    "request key",
  );
  expect((await patientConversations(f.portal, r.id)).messages).toHaveLength(2);
});
it("rejects stale staff drafts and stale patient-visible versions without silently dropping new messages", async () => {
  const f = await fixture(),
    id = await open(f),
    s = await staffInput(f, id, "REPLY", "Stale clinical draft"),
    p = await patientInput(f, id);
  await sendPatientMessage(f.portal, {
    ...p,
    operationKey: randomUUID(),
    body: "A second patient message",
  });
  await expect(changeConversation(f.doctor, s)).rejects.toThrow("draft is retained");
  await expect(sendPatientMessage(f.portal, { ...p, operationKey: randomUUID() })).rejects.toThrow(
    "Conversation changed",
  );
});
it("does not invalidate a patient's compose version when staff add a private note", async () => {
  const f = await fixture(),
    id = await open(f),
    p = await patientInput(f, id);
  await changeConversation(f.technician, await staffInput(f, id));
  await sendPatientMessage(f.portal, p);
  expect((await patientConversations(f.portal, id)).messages).toHaveLength(2);
});
it("serializes competing messages against the same visible version", async () => {
  const f = await fixture(),
    id = await open(f),
    d = await patientInput(f, id),
    out = await Promise.allSettled([
      sendPatientMessage(f.portal, d),
      sendPatientMessage(f.portal, { ...d, operationKey: randomUUID(), body: "Competing message" }),
    ]);
  expect(out.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect((await patientConversations(f.portal, id)).messages).toHaveLength(2);
});
it("rejects stale guidance, pauses new messages and preserves readable old conversations", async () => {
  const f = await fixture(),
    id = await open(f),
    d = await patientInput(f, id);
  await policy(f, true);
  await expect(sendPatientMessage(f.portal, d)).rejects.toThrow("guidance changed");
  await policy(f, false);
  const w = await patientConversations(f.portal, id);
  expect(w.policy!.enabled).toBe(false);
  expect(w.messages).toHaveLength(1);
  await expect(sendPatientMessage(f.portal, await patientInput(f, id))).rejects.toThrow(
    "unavailable",
  );
  await changeConversation(
    f.doctor,
    await staffInput(
      f,
      id,
      "REPLY",
      "Practice response remains possible while new messages are paused",
    ),
  );
  expect((await patientConversations(f.portal, id)).messages).toHaveLength(2);
});
it("rejects routing to non-clinical, inactive or wrong-team staff", async () => {
  const f = await fixture(),
    id = await open(f);
  await expect(
    changeConversation(f.doctor, { ...(await staffInput(f, id, "ROUTE")), ownerId: f.desk.userId }),
  ).rejects.toThrow("active clinical owner");
  await expect(
    changeConversation(f.doctor, {
      ...(await staffInput(f, id, "ROUTE")),
      ownerId: f.technician.userId,
      team: "OPTOMETRISTS",
    }),
  ).rejects.toThrow("active clinical owner");
  await owner.membership.updateMany({
    where: { practiceId: f.doctor.practiceId, userId: f.technician.userId },
    data: { active: false },
  });
  await expect(
    changeConversation(f.doctor, {
      ...(await staffInput(f, id, "ROUTE")),
      ownerId: f.technician.userId,
      team: "TECHNICIANS",
    }),
  ).rejects.toThrow("active clinical owner");
});
it("returns inactive owners to visible reassignment work and filters open inbox ownership correctly", async () => {
  const f = await fixture(),
    id = await open(f);
  await changeConversation(f.doctor, {
    ...(await staffInput(f, id, "ROUTE")),
    ownerId: f.technician.userId,
    team: "TECHNICIANS",
  });
  expect((await conversationInbox(f.technician, { owner: "MINE" })).rows).toHaveLength(1);
  await owner.membership.updateMany({
    where: { practiceId: f.doctor.practiceId, userId: f.technician.userId },
    data: { active: false },
  });
  expect((await conversationInbox(f.doctor, { owner: "UNASSIGNED" })).rows).toHaveLength(1);
  expect((await conversationInbox(f.doctor, { q: "not-a-match" })).rows).toEqual([]);
});
it("denies registration and administrative-only clinical reads and rejects forged or revoked staff roles", async () => {
  const f = await fixture(),
    id = await open(f);
  await expect(conversationInbox(f.desk)).rejects.toThrow("role");
  await expect(conversationWorkspace(f.desk, f.patientId, id)).rejects.toThrow("role");
  await expect(messagingSettings(f.technician)).rejects.toThrow("role");
  await expect(conversationInbox({ ...f.technician, roles: ["OPTOMETRIST"] })).rejects.toThrow(
    "access changed",
  );
  await owner.membership.updateMany({
    where: { practiceId: f.doctor.practiceId, userId: f.doctor.userId },
    data: { roles: ["ADMIN"] },
  });
  f.doctor.roles = ["ADMIN"];
  expect(await messagingSettings(f.doctor)).toHaveLength(1);
  await expect(conversationInbox(f.doctor)).rejects.toThrow("role");
});
it("rejects foreign conversations and forged portal identities without revealing thread content", async () => {
  const f = await fixture(),
    other = await fixture(),
    id = await open(f);
  await expect(patientConversations(other.portal, id)).rejects.toThrow("unavailable");
  await expect(conversationWorkspace(other.doctor, other.patientId, id)).rejects.toThrow(
    "unavailable",
  );
  await expect(
    sendPatientMessage(other.portal, {
      ...(await patientInput(other)),
      conversationId: id,
      publicVersion: 1,
    }),
  ).rejects.toThrow("unavailable");
  await expect(
    patientConversations({ ...f.portal, patientId: other.patientId }, id),
  ).rejects.toThrow();
  await expect(inPortal(f.portal, (tx) => messagingAccess(tx, f.doctor))).rejects.toThrow(
    "Staff access",
  );
});
it("does not grant portal raw access to clinical conversations, private events or policy administration", async () => {
  const f = await fixture(),
    id = await open(f);
  await changeConversation(f.technician, await staffInput(f, id));
  await inPortal(f.portal, async (tx) => {
    await intakePortalScope(tx, f.portal);
    expect(await tx.clinicalConversation.findMany()).toEqual([]);
    expect(await tx.clinicalConversationEvent.findMany()).toEqual([]);
    expect(await tx.clinicalMessagingPolicy.findMany()).toEqual([]);
    const r = await tx.$queryRaw<
      { data: unknown }[]
    >`SELECT * FROM clinical_message_portal_messages(${f.doctor.practiceId},${randomUUID()},${id})`;
    expect(r).toEqual([]);
  });
});
it("checks current adult access on unchanged retries and after revocation", async () => {
  const f = await fixture(),
    d = await patientInput(f);
  await sendPatientMessage(f.portal, d);
  await owner.patient.update({
    where: { id: f.patientId },
    data: { dateOfBirth: new Date("2020-01-02") },
  });
  await expect(sendPatientMessage(f.portal, d)).rejects.toThrow("adult");
  const g = await fixture(),
    c = await patientInput(g);
  await sendPatientMessage(g.portal, c);
  await disablePortalAccess(g.doctor, g.patientId);
  await expect(sendPatientMessage(g.portal, c)).rejects.toThrow();
  await expect(patientConversations(g.portal)).rejects.toThrow();
});
it("preserves immutable events, private audit history and complete record export evidence", async () => {
  const f = await fixture(),
    id = await open(f);
  await changeConversation(f.technician, await staffInput(f, id));
  await expect(
    owner.clinicalConversationEvent.updateMany({
      where: { conversationId: id },
      data: { body: "Edited original" },
    }),
  ).rejects.toThrow();
  const r = await inPractice(f.doctor.practiceId, (tx) =>
    clinicalConversationRecordTx(tx, f.doctor, f.patientId),
  );
  expect(r.events).toHaveLength(2);
  expect(r.events[0].policySnapshot).toMatchObject({ version: 1 });
  expect(r.events[1].body).toContain("Private clinical coordination");
  const a = await patientActivity(f.doctor, f.patientId, "changes");
  expect(
    a.items.some(
      (e) =>
        e.action === "CLINICAL_CONVERSATION_PATIENT_MESSAGE" &&
        e.href?.endsWith(`conversation=${id}`),
    ),
  ).toBe(true);
  const stamp = await inPractice(f.doctor.practiceId, (tx) =>
    latestPatientChange(tx, f.doctor.practiceId, f.patientId),
  );
  await conversationWorkspace(f.doctor, f.patientId, id);
  expect(
    await inPractice(f.doctor.practiceId, (tx) =>
      latestPatientChange(tx, f.doctor.practiceId, f.patientId),
    ),
  ).toEqual(stamp);
});
it("rejects missing acknowledgments, invalid dates and whitespace-only messages before writing", async () => {
  const f = await fixture(),
    d = await patientInput(f);
  await expect(sendPatientMessage(f.portal, { ...d, selfAttested: false })).rejects.toThrow();
  await expect(sendPatientMessage(f.portal, { ...d, body: "   " })).rejects.toThrow();
  const id = await open(f);
  await expect(
    changeConversation(f.doctor, { ...(await staffInput(f, id, "ROUTE")), dueOn: "2030-02-31" }),
  ).rejects.toThrow("valid date");
});
it("isolates different adult patients inside the same practice, including direct safe-function requests", async () => {
  const { createPatient } = await import("../src/lib/services"),
    { issuePortalInvite, activatePortal, resolvePortalSession } =
      await import("../src/lib/portal/auth");
  const f = await fixture(),
    id = await open(f),
    p = await createPatient(f.doctor, {
      firstName: "Synthetic",
      lastName: "Other Adult",
      dateOfBirth: "1991-02-03",
      phone: "+12085550124",
      email: `${randomUUID()}@example.test`,
      guardian: "",
      insurance: "",
      allergies: "Unknown",
      medications: "Not reviewed",
      medicalHistory: "",
      ocularHistory: "",
    }),
    invite = await issuePortalInvite(f.doctor, {
      patientId: p.id,
      demographicsVersion: p.demographicsVersion,
      identityVerified: true,
    }),
    token = new URL(invite.url, "http://localhost").searchParams.get("token")!,
    activated = await activatePortal(token, "Synthetic-Intake-2026!"),
    other = await resolvePortalSession(activated.token),
    w = await patientConversations(other);
  expect(w.threads).toEqual([]);
  await expect(patientConversations(other, id)).rejects.toThrow("unavailable");
  await expect(
    sendPatientMessage(other, {
      operationKey: randomUUID(),
      conversationId: id,
      publicVersion: 1,
      subject: "Foreign question",
      topic: "GENERAL",
      body: "A different adult cannot join this conversation",
      policyId: w.policy!.id,
      policyFingerprint: w.policyFingerprint,
      selfAttested: true,
    }),
  ).rejects.toThrow("unavailable");
  await inPortal(other, async (tx) => {
    await intakePortalScope(tx, other);
    expect(
      await tx.$queryRaw`SELECT * FROM clinical_message_portal_messages(${other.practiceId},${f.patientId},${id})`,
    ).toEqual([]);
  });
});
it("requires atomic first-message pairing and rejects raw private-note status changes", async () => {
  const f = await fixture(),
    id = await open(f),
    event = (await conversationWorkspace(f.doctor, f.patientId, id)).selected!.latest;
  await expect(
    inPractice(f.doctor.practiceId, async (tx) => {
      await messagingAccess(tx, f.technician);
      await tx.clinicalConversationEvent.create({
        data: {
          ...event,
          id: randomUUID(),
          version: 2,
          publicVersion: 1,
          kind: "NOTE",
          body: "Forged private note that clears unread status",
          status: "WAITING_PATIENT",
          accessId: null,
          accessVersion: null,
          policyId: null,
          policySnapshot: undefined,
          actorId: f.technician.userId,
          actorName: f.technician.name,
          operationKey: randomUUID(),
        },
      });
    }),
  ).rejects.toThrow("Private notes cannot change");
  await expect(
    inPortal(f.portal, async (tx) => {
      await intakePortalScope(tx, f.portal);
      await tx.$executeRaw`INSERT INTO "ClinicalConversation"(id,"practiceId","patientId",subject,topic,"accessId","actorName") VALUES(${randomUUID()},${f.portal.practiceId},${f.patientId},'Orphan conversation','GENERAL',${f.portal.accessId},${f.portal.name})`;
    }),
  ).rejects.toThrow("first patient message");
  expect((await patientConversations(f.portal)).threads).toHaveLength(1);
});
it("version-checks messaging policy administration and safely replays unchanged policy saves", async () => {
  const f = await fixture(),
    rows = await messagingSettings(f.doctor),
    d = {
      operationKey: randomUUID(),
      version: rows[0].version,
      enabled: false,
      responseExpectation: rows[0].responseExpectation,
      urgentGuidance: rows[0].urgentGuidance,
      reason: "Pause new patient messages",
      reviewed: true,
    },
    r = await saveMessagingPolicy(f.doctor, d);
  expect(await saveMessagingPolicy(f.doctor, d)).toEqual(r);
  await expect(saveMessagingPolicy(f.doctor, { ...d, enabled: true })).rejects.toThrow(
    "request key",
  );
  await expect(saveMessagingPolicy(f.doctor, { ...d, operationKey: randomUUID() })).rejects.toThrow(
    "policy changed",
  );
});
