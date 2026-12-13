import { randomUUID } from "node:crypto";
import type { ClinicalConversationEvent } from "@prisma/client";
import { authorize, audit, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { assertWorkStaff } from "../work/access";
import { patientLock } from "../billing/service";
import { inPortal, inPortalTx, portalEvent, type PortalContext } from "../portal/auth";
import { portalMutation, portalMutationTx } from "../portal/service";
import { intakePortalScope } from "../intake/service";
import { fingerprint } from "../prescriptions/lifecycle";
import { todayKey } from "../format";
import {
  policyInput,
  patientMessageInput,
  staffMessageInput,
  type PolicySnapshot,
} from "./contract";
export async function messagingAccess(
  tx: Tx,
  ctx: Context,
  mode: "read" | "reply" | "settings" = "read",
) {
  await authorize(
    ctx,
    mode === "settings" ? "settings" : mode === "reply" ? "clinicalReply" : "clinicalMessaging",
  );
  await assertWorkStaff(tx, ctx);
  const [scope] = await tx.$queryRaw<
    { portal: string | null }[]
  >`SELECT current_setting('app.portal_patient_id',true) AS portal`;
  if (scope?.portal) throw new Error("Staff access is required.");
  await tx.$executeRaw`SELECT set_config('app.clinical_message_actor',${ctx.userId},true)`;
}
export async function messagingSettings(ctx: Context) {
  return inPractice(ctx.practiceId, async (tx) => {
    await messagingAccess(tx, ctx, "settings");
    const rows = await tx.clinicalMessagingPolicy.findMany({
      where: { practiceId: ctx.practiceId },
      orderBy: { version: "desc" },
      take: 501,
    });
    if (rows.length > 500)
      throw new Error("Messaging policy history exceeds the complete 500-version limit.");
    return rows;
  });
}
export async function saveMessagingPolicy(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => saveMessagingPolicyTx(tx, ctx, input));
}
export async function saveMessagingPolicyTx(tx: Tx, ctx: Context, input: unknown) {
  const d = policyInput.parse(input);
  return (async () => {
    await messagingAccess(tx, ctx, "settings");
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":clinical-message-policy"}))`;
    const old = await tx.clinicalMessagingPolicy.findFirst({
      where: { practiceId: ctx.practiceId, actorId: ctx.userId, operationKey: d.operationKey },
    });
    if (old) {
      if (old.fingerprint !== fingerprint(d))
        throw new Error("This request key was used for different details.");
      return { id: old.id };
    }
    const latest = await tx.clinicalMessagingPolicy.findFirst({
      where: { practiceId: ctx.practiceId },
      orderBy: { version: "desc" },
    });
    if ((latest?.version ?? 0) !== d.version)
      throw new Error("Messaging policy changed. Reload before saving.");
    if (d.version >= 500) throw new Error("Messaging policy history limit reached.");
    const r = await tx.clinicalMessagingPolicy.create({
      data: {
        practiceId: ctx.practiceId,
        version: d.version + 1,
        enabled: d.enabled,
        responseExpectation: d.responseExpectation,
        urgentGuidance: d.urgentGuidance,
        reason: d.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
        operationKey: d.operationKey,
        fingerprint: fingerprint(d),
      },
    });
    await audit(tx, ctx, "CLINICAL_MESSAGING_POLICY_SAVED", "ClinicalMessagingPolicy", r.id, {
      version: r.version,
      enabled: r.enabled,
      reason: d.reason,
    });
    return { id: r.id };
  })();
}
export type PatientThread = {
  id: string;
  subject: string;
  topic: string;
  createdAt: Date;
  status: string;
  publicVersion: number;
  updatedAt: Date;
};
export type PatientMessage = {
  id: string;
  sender: string;
  body: string;
  actorName: string;
  createdAt: Date;
  publicVersion: number;
  policySnapshot: PolicySnapshot | null;
};
async function patientPolicy(tx: Tx, ctx: PortalContext) {
  const [r] = await tx.$queryRaw<
    { data: PolicySnapshot }[]
  >`SELECT clinical_message_portal_policy(${ctx.practiceId},${ctx.patientId}) AS data`;
  return r?.data ?? null;
}
async function patientThreads(tx: Tx, ctx: PortalContext) {
  const rows = await tx.$queryRaw<
    PatientThread[]
  >`SELECT * FROM clinical_message_portal_threads(${ctx.practiceId},${ctx.patientId})`;
  if (rows.length > 500)
    throw new Error("Conversation history limit reached. Contact the practice.");
  return rows;
}
export async function patientConversations(ctx: PortalContext, selectedId?: string) {
  return inPortal(ctx, async (tx) => {
    await intakePortalScope(tx, ctx);
    const policy = await patientPolicy(tx, ctx),
      threads = await patientThreads(tx, ctx),
      selected = selectedId ? threads.find((t) => t.id === selectedId) : null;
    if (selectedId && !selected) throw new Error("Conversation unavailable.");
    const messages = selected
      ? await tx.$queryRaw<
          PatientMessage[]
        >`SELECT * FROM clinical_message_portal_messages(${ctx.practiceId},${ctx.patientId},${selected.id})`
      : [];
    if (messages.length > 1000)
      throw new Error("Conversation history exceeds the complete review limit.");
    await portalEvent(
      tx,
      { practiceId: ctx.practiceId, patientId: ctx.patientId },
      "CLINICAL_CONVERSATIONS_VIEWED",
      { conversationId: selected?.id ?? null },
      `portal:${ctx.accessId}`,
      ctx.name,
    );
    return {
      timezone: ctx.timezone,
      policy,
      policyFingerprint: policy ? fingerprint(policy) : "",
      threads,
      selected,
      messages,
    };
  });
}
export async function sendPatientMessage(ctx: PortalContext, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => sendPatientMessageTx(tx, ctx, input));
}
export async function sendPatientMessageTx(tx: Tx, ctx: PortalContext, input: unknown) {
  const d = patientMessageInput.parse(input);
  return portalMutationTx(
    tx,
    ctx,
    "CLINICAL_MESSAGE",
    d,
    async (tx) => {
      const policy = await patientPolicy(tx, ctx);
      if (
        !policy?.enabled ||
        policy.id !== d.policyId ||
        fingerprint(policy) !== d.policyFingerprint
      )
        throw new Error(
          "Messaging guidance changed or messaging is unavailable. Reload and review the current guidance.",
        );
      const threads = await patientThreads(tx, ctx);
      if (d.conversationId) {
        const thread = threads.find((t) => t.id === d.conversationId);
        if (!thread) throw new Error("Conversation unavailable.");
        if (thread.publicVersion !== d.publicVersion)
          throw new Error(
            "Conversation changed. Refresh the conversation, review the new messages and confirm again; your draft is retained.",
          );
      } else if (threads.length >= 500)
        throw new Error("Conversation history limit reached. Contact the practice.");
      const id = d.conversationId || randomUUID();
      await tx.$queryRaw`SELECT clinical_message_patient_append(${ctx.practiceId},${ctx.patientId},${id},${!d.conversationId},${d.publicVersion},${d.subject},${d.topic},${d.body},${policy.id},${JSON.stringify(policy)}::jsonb,${randomUUID()},${d.operationKey},${fingerprint(d)})`;
      await portalEvent(
        tx,
        { practiceId: ctx.practiceId, patientId: ctx.patientId },
        "CLINICAL_MESSAGE_SENT",
        { conversationId: id },
        `portal:${ctx.accessId}`,
        ctx.name,
      );
      return { id };
    },
    (tx) => intakePortalScope(tx, ctx),
  );
}
export const conversationBasis = (events: ClinicalConversationEvent[]) => fingerprint(events);
export async function clinicalConversationRecordTx(tx: Tx, ctx: Context, patientId: string) {
  await messagingAccess(tx, ctx);
  const where = { practiceId: ctx.practiceId, patientId },
    threads = await tx.clinicalConversation.findMany({
      where,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 501,
    }),
    events = await tx.clinicalConversationEvent.findMany({
      where,
      orderBy: [{ conversationId: "asc" }, { version: "asc" }],
      take: 10001,
    });
  if (threads.length > 500 || events.length > 10000)
    throw new Error("Clinical conversation evidence exceeds complete export limits.");
  return { schemaVersion: 1, threads, events };
}
async function staffThread(tx: Tx, ctx: Context, patientId: string, id: string) {
  const thread = await tx.clinicalConversation.findFirst({
    where: { practiceId: ctx.practiceId, patientId, id },
  });
  if (!thread) throw new Error("Conversation unavailable.");
  const events = await tx.clinicalConversationEvent.findMany({
    where: { practiceId: ctx.practiceId, conversationId: id },
    orderBy: { version: "asc" },
    take: 1001,
  });
  if (events.length > 1000 || !events.length)
    throw new Error("Conversation history unavailable or exceeds the complete 1,000-event limit.");
  return { thread, events, latest: events.at(-1)!, basisFingerprint: conversationBasis(events) };
}
export async function conversationWorkspace(ctx: Context, patientId: string, id?: string) {
  return inPractice(ctx.practiceId, async (tx) => {
    await messagingAccess(tx, ctx);
    const patient = await patientLock(tx, ctx, patientId),
      record = await clinicalConversationRecordTx(tx, ctx, patientId),
      threads = record.threads.map((t) => ({
        ...t,
        latest: record.events.filter((e) => e.conversationId === t.id).at(-1)!,
      })),
      selected = id ? await staffThread(tx, ctx, patientId, id) : null,
      staff = await tx.membership.findMany({
        where: {
          practiceId: ctx.practiceId,
          active: true,
          user: { active: true },
          roles: { hasSome: ["TECHNICIAN", "OPTOMETRIST"] },
        },
        select: { userId: true, roles: true, user: { select: { name: true } } },
        orderBy: { userId: "asc" },
        take: 501,
      });
    if (staff.length > 500) throw new Error("Clinical routing selection exceeds 500 active staff.");
    await audit(tx, ctx, "CLINICAL_CONVERSATIONS_VIEWED", "Patient", patientId, {
      conversationId: id ?? "",
    });
    return { patient, threads, selected, staff, timezone: ctx.timezone };
  });
}
export async function changeConversation(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => changeConversationTx(tx, ctx, input));
}
export async function changeConversationTx(tx: Tx, ctx: Context, input: unknown) {
  const d = staffMessageInput.parse(input);
  return (async () => {
    await messagingAccess(tx, ctx, ["REPLY", "RESOLVE"].includes(d.kind) ? "reply" : "read");
    await patientLock(tx, ctx, d.patientId);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":clinical-message-operation:" + ctx.userId + ":" + d.operationKey}))`;
    const old = await tx.clinicalConversationEvent.findFirst({
      where: { practiceId: ctx.practiceId, actorId: ctx.userId, operationKey: d.operationKey },
    });
    if (old) {
      if (old.fingerprint !== fingerprint(d))
        throw new Error("This request key was used for different details.");
      return { id: old.conversationId };
    }
    const w = await staffThread(tx, ctx, d.patientId, d.conversationId),
      prev = w.latest;
    if (prev.version !== d.version || w.basisFingerprint !== d.basisFingerprint)
      throw new Error(
        "Conversation changed. Reload and review new messages before saving; your draft is retained.",
      );
    if (prev.version >= 1000) throw new Error("Conversation history limit reached.");
    if (d.kind === "REPLY" && prev.status === "RESOLVED")
      throw new Error("Reopen before replying to a resolved conversation.");
    if (d.kind === "ROUTE" && prev.status === "RESOLVED")
      throw new Error("Reopen before changing ownership or follow-up dates.");
    if (d.kind === "REOPEN" && prev.status !== "RESOLVED")
      throw new Error("Only resolved conversations can reopen.");
    if (
      d.kind === "RESOLVE" &&
      (prev.status === "RESOLVED" ||
        w.events.filter((e) => ["OPEN", "MESSAGE", "REPLY"].includes(e.kind)).at(-1)?.kind !==
          "REPLY")
    )
      throw new Error("Reply to the latest patient message before resolving the conversation.");
    if (d.kind === "ROUTE" && d.ownerId) {
      const owner = await tx.membership.findFirst({
        where: {
          practiceId: ctx.practiceId,
          userId: d.ownerId,
          active: true,
          user: { active: true },
          roles: {
            hasSome: d.team === "OPTOMETRISTS" ? ["OPTOMETRIST"] : ["TECHNICIAN", "OPTOMETRIST"],
          },
        },
      });
      if (!owner) throw new Error("Choose an active clinical owner matching the selected team.");
    }
    let status = prev.status;
    if (d.kind === "REPLY") status = "WAITING_PATIENT";
    if (d.kind === "RESOLVE") status = "RESOLVED";
    if (d.kind === "REOPEN") status = "NEEDS_REVIEW";
    const row = await tx.clinicalConversationEvent.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: d.patientId,
        conversationId: d.conversationId,
        version: prev.version + 1,
        publicVersion: prev.publicVersion + (["NOTE", "ROUTE"].includes(d.kind) ? 0 : 1),
        kind: d.kind,
        body: d.body,
        status,
        ownerId: d.kind === "ROUTE" ? d.ownerId || null : prev.ownerId,
        team: d.kind === "ROUTE" ? d.team : prev.team,
        dueOn:
          d.kind === "ROUTE" ? (d.dueOn ? new Date(d.dueOn + "T00:00:00Z") : null) : prev.dueOn,
        actorId: ctx.userId,
        actorName: ctx.name,
        operationKey: d.operationKey,
        fingerprint: fingerprint(d),
      },
    });
    await audit(tx, ctx, "CLINICAL_CONVERSATION_" + d.kind, "Patient", d.patientId, {
      conversationId: d.conversationId,
      eventId: row.id,
      reason: d.kind === "REPLY" ? "Explicit patient-visible reply" : d.body,
    });
    return { id: d.conversationId };
  })();
}
export async function conversationInbox(
  ctx: Context,
  filter: { q?: string; status?: string; team?: string; owner?: string } = {},
) {
  return inPractice(ctx.practiceId, async (tx) => {
    await messagingAccess(tx, ctx);
    const rows = await tx.$queryRaw<
      {
        id: string;
        patientId: string;
        subject: string;
        topic: string;
        createdAt: Date;
        firstName: string;
        lastName: string;
        mrn: string;
        status: string;
        ownerId: string | null;
        ownerName: string | null;
        ownerActive: boolean;
        team: string;
        dueOn: Date | null;
        updatedAt: Date;
        lastPatientAt: Date | null;
      }[]
    >`SELECT c.id,c."patientId",c.subject,c.topic,c."createdAt",p."firstName",p."lastName",p.mrn,e.status,e."ownerId",u.name AS "ownerName",EXISTS(SELECT FROM "Membership" m JOIN "User" a ON a.id=m."userId" WHERE m."practiceId"=c."practiceId" AND m."userId"=e."ownerId" AND m.active AND a.active AND CASE e.team WHEN 'OPTOMETRISTS' THEN 'OPTOMETRIST'=ANY(m.roles) ELSE m.roles && ARRAY['TECHNICIAN','OPTOMETRIST']::"Role"[] END) AS "ownerActive",e.team,e."dueOn",e."createdAt" AS "updatedAt",(SELECT max(x."createdAt") FROM "ClinicalConversationEvent" x WHERE x."practiceId"=c."practiceId" AND x."conversationId"=c.id AND x.kind IN ('OPEN','MESSAGE')) AS "lastPatientAt" FROM "ClinicalConversation" c JOIN "Patient" p ON p."practiceId"=c."practiceId" AND p.id=c."patientId" JOIN LATERAL(SELECT * FROM "ClinicalConversationEvent" x WHERE x."practiceId"=c."practiceId" AND x."conversationId"=c.id ORDER BY version DESC LIMIT 1)e ON true LEFT JOIN "User" u ON u.id=e."ownerId" WHERE c."practiceId"=${ctx.practiceId} ORDER BY c."createdAt",c.id LIMIT 2001`;
    if (rows.length > 2000)
      throw new Error("Clinical inbox exceeds the complete 2,000-conversation limit.");
    const day = todayKey(ctx.timezone),
      all = rows.map((r) => ({
        ...r,
        overdue: r.status !== "RESOLVED" && !!r.dueOn && r.dueOn.toISOString().slice(0, 10) < day,
        needsOwner: r.status !== "RESOLVED" && (!r.ownerId || !r.ownerActive),
      })),
      q = (typeof filter.q === "string" ? filter.q : "").trim().toLowerCase().slice(0, 100),
      status = ["ALL", "NEEDS_REVIEW", "WAITING_PATIENT", "RESOLVED"].includes(filter.status ?? "")
        ? filter.status!
        : "OPEN",
      team = ["TECHNICIANS", "OPTOMETRISTS"].includes(filter.team ?? "") ? filter.team! : "ALL",
      owner = ["MINE", "UNASSIGNED", "OVERDUE"].includes(filter.owner ?? "")
        ? filter.owner!
        : "ALL",
      filtered = all.filter(
        (r) =>
          (status === "ALL" ||
            (status === "OPEN" ? r.status !== "RESOLVED" : r.status === status)) &&
          (team === "ALL" || r.team === team) &&
          (owner === "ALL" ||
            (owner === "MINE"
              ? r.ownerId === ctx.userId
              : owner === "UNASSIGNED"
                ? r.needsOwner
                : r.overdue)) &&
          `${r.firstName} ${r.lastName} ${r.mrn} ${r.subject}`.toLowerCase().includes(q),
      );
    await audit(tx, ctx, "CLINICAL_CONVERSATION_INBOX_VIEWED", "Practice", ctx.practiceId);
    return {
      rows: filtered,
      counts: {
        open: all.filter((r) => r.status !== "RESOLVED").length,
        unanswered: all.filter((r) => r.status === "NEEDS_REVIEW").length,
        unassigned: all.filter((r) => r.needsOwner).length,
        overdue: all.filter((r) => r.overdue).length,
      },
      filters: { q, status, team, owner },
      timezone: ctx.timezone,
    };
  });
}

export { staffThread as conversationSourceTx };
