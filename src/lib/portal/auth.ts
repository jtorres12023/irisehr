import { randomBytes, createHash } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db, inPractice, type Tx, assertSyntheticMode } from "../db";
import { authorize, audit, type Context } from "../auth";
import { hashPassword, checkPassword } from "../password";
import { patientLock } from "../billing/service";
import { todayKey } from "../format";
export type PortalContext = {
  accessId: string;
  accessVersion: number;
  practiceId: string;
  patientId: string;
  practiceName: string;
  address: string;
  timezone: string;
  name: string;
  sessionId: string;
};
export const tokenHash = (s: string) => createHash("sha256").update(s).digest("hex");
export function adult(dob: Date, day: string) {
  const birth = dob.toISOString().slice(0, 10);
  return (
    Number(day.slice(0, 4)) - Number(birth.slice(0, 4)) - (day.slice(5) < birth.slice(5) ? 1 : 0) >=
    18
  );
}
export async function portalEvent(
  tx: Tx,
  scope: { practiceId: string; patientId: string },
  kind: string,
  data: unknown,
  actorId: string,
  actorName: string,
) {
  await tx.portalEvent.create({
    data: { ...scope, kind, data: JSON.parse(JSON.stringify(data)), actorId, actorName },
  });
}
export async function issuePortalInvite(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => issuePortalInviteTx(tx, ctx, input));
}
export async function issuePortalInviteTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "portalManage");
  const d = z
    .strictObject({
      patientId: z.string().min(1).max(200),
      demographicsVersion: z.number().int().nonnegative(),
      identityVerified: z.literal(true),
    })
    .parse(input);
  return (async () => {
    const p = await patientLock(tx, ctx, d.patientId);
    if (p.demographicsVersion !== d.demographicsVersion)
      throw new Error("Patient details changed. Reload and verify identity again.");
    if (!adult(p.dateOfBirth, todayKey(ctx.timezone)))
      throw new Error(
        "Direct portal access is limited to adults. Dependent/proxy access requires a future workflow.",
      );
    if (!z.email().safeParse(p.email).success)
      throw new Error("Record and verify the patient's current email first.");
    const old = await tx.portalAccess.findUnique({
      where: { practiceId_patientId: { practiceId: ctx.practiceId, patientId: p.id } },
    });
    const access = old
      ? await tx.portalAccess.update({
          where: { id: old.id },
          data: {
            email: p.email,
            identityVersion: p.demographicsVersion,
            status: "INVITED",
            passwordHash: null,
            version: { increment: 1 },
            failedLogins: 0,
            lockedUntil: null,
          },
        })
      : await tx.portalAccess.create({
          data: {
            practiceId: ctx.practiceId,
            patientId: p.id,
            email: p.email,
            identityVersion: p.demographicsVersion,
            loginId: `P-${randomBytes(8).toString("hex")}`,
          },
        });
    await tx.portalSession.deleteMany({ where: { accessId: access.id } });
    await tx.portalInvite.updateMany({
      where: { accessId: access.id, revokedAt: null, consumedAt: null },
      data: { revokedAt: new Date() },
    });
    await tx.portalPaymentIntent.updateMany({
      where: {
        practiceId: ctx.practiceId,
        patientId: p.id,
        status: { in: ["CREATED", "UNKNOWN"] },
      },
      data: {
        status: "REQUIRES_REVIEW",
        reason: "Portal access was reset; review the pending sandbox payment.",
      },
    });
    const token = randomBytes(32).toString("hex"),
      expiresAt = new Date(Date.now() + 24 * 3600000);
    await tx.portalInvite.create({
      data: {
        accessId: access.id,
        accessVersion: access.version,
        tokenHash: tokenHash(token),
        expiresAt,
      },
    });
    await portalEvent(
      tx,
      { practiceId: ctx.practiceId, patientId: p.id },
      "ACCESS_INVITED",
      { loginId: access.loginId, expiresAt: expiresAt.toISOString() },
      ctx.userId,
      ctx.name,
    );
    await audit(tx, ctx, "BILLING_PORTAL_ACCESS_INVITED", "Patient", p.id);
    return {
      loginId: access.loginId,
      url: `/portal/activate?token=${token}`,
      expiresAt: expiresAt.toISOString(),
    };
  })();
}
export async function disablePortalAccess(ctx: Context, patientId: string) {
  await authorize(ctx, "portalManage");
  return inPractice(ctx.practiceId, async (tx) => {
    const p = await patientLock(tx, ctx, patientId),
      a = await tx.portalAccess.findUnique({
        where: { practiceId_patientId: { practiceId: ctx.practiceId, patientId: p.id } },
      });
    if (!a) throw new Error("Portal access not found.");
    await tx.portalAccess.update({
      where: { id: a.id },
      data: { status: "DISABLED", version: { increment: 1 } },
    });
    await tx.portalSession.deleteMany({ where: { accessId: a.id } });
    await tx.portalInvite.updateMany({
      where: { accessId: a.id, consumedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await tx.portalPaymentIntent.updateMany({
      where: {
        practiceId: ctx.practiceId,
        patientId: p.id,
        status: { in: ["CREATED", "UNKNOWN"] },
      },
      data: {
        status: "REQUIRES_REVIEW",
        reason: "Portal access was disabled; staff review is required.",
      },
    });
    await portalEvent(
      tx,
      { practiceId: ctx.practiceId, patientId: p.id },
      "ACCESS_DISABLED",
      {},
      ctx.userId,
      ctx.name,
    );
  });
}
async function createSession(tx: Tx, access: { id: string; version: number }) {
  const token = randomBytes(32).toString("hex");
  await tx.portalSession.create({
    data: {
      id: tokenHash(token),
      accessId: access.id,
      accessVersion: access.version,
      expiresAt: new Date(Date.now() + 3600000),
    },
  });
  return token;
}
export async function activatePortal(token: string, password: string) {
  assertSyntheticMode();
  z.string()
    .regex(/^[a-f0-9]{64}$/)
    .parse(token);
  z.string().min(12).max(128).parse(password);
  const invite = await db.portalInvite.findUnique({
    where: { tokenHash: tokenHash(token) },
    include: { access: true },
  });
  if (!invite) throw new Error("This activation link is unavailable. Contact the practice.");
  return inPractice(invite.access.practiceId, async (tx) => {
    const p = await patientLock(tx, invite.access, invite.access.patientId);
    await tx.$queryRaw`SELECT id FROM "PortalInvite" WHERE id=${invite.id} FOR UPDATE`;
    const i = await tx.portalInvite.findUniqueOrThrow({
      where: { id: invite.id },
      include: { access: true },
    });
    if (
      i.consumedAt ||
      i.revokedAt ||
      i.expiresAt <= new Date() ||
      i.access.status !== "INVITED" ||
      i.access.version !== i.accessVersion ||
      p.demographicsVersion !== i.access.identityVersion ||
      !adult(
        p.dateOfBirth,
        todayKey(
          (await tx.practice.findUniqueOrThrow({ where: { id: i.access.practiceId } })).timezone,
        ),
      )
    )
      throw new Error("This activation link is unavailable. Contact the practice.");
    await tx.portalAccess.update({
      where: { id: i.access.id },
      data: {
        status: "ACTIVE",
        passwordHash: hashPassword(password),
        failedLogins: 0,
        lockedUntil: null,
      },
    });
    await tx.portalInvite.update({ where: { id: i.id }, data: { consumedAt: new Date() } });
    const session = await createSession(tx, i.access);
    await portalEvent(
      tx,
      { practiceId: i.access.practiceId, patientId: p.id },
      "ACCESS_ACTIVATED",
      {},
      `portal:${i.access.id}`,
      `${p.firstName} ${p.lastName}`,
    );
    return { token: session, loginId: i.access.loginId };
  });
}
export async function activatePortalTx(tx: Tx, token: string, password: string) {
  assertSyntheticMode();
  z.string()
    .regex(/^[a-f0-9]{64}$/)
    .parse(token);
  z.string().min(12).max(128).parse(password);
  const invite = await tx.portalInvite.findUnique({
    where: { tokenHash: tokenHash(token) },
    include: { access: true },
  });
  if (!invite) throw new Error("This activation link is unavailable. Contact the practice.");
  return (async () => {
    const p = await patientLock(tx, invite.access, invite.access.patientId);
    await tx.$queryRaw`SELECT id FROM "PortalInvite" WHERE id=${invite.id} FOR UPDATE`;
    const i = await tx.portalInvite.findUniqueOrThrow({
      where: { id: invite.id },
      include: { access: true },
    });
    if (
      i.consumedAt ||
      i.revokedAt ||
      i.expiresAt <= new Date() ||
      i.access.status !== "INVITED" ||
      i.access.version !== i.accessVersion ||
      p.demographicsVersion !== i.access.identityVersion ||
      !adult(
        p.dateOfBirth,
        todayKey(
          (await tx.practice.findUniqueOrThrow({ where: { id: i.access.practiceId } })).timezone,
        ),
      )
    )
      throw new Error("This activation link is unavailable. Contact the practice.");
    await tx.portalAccess.update({
      where: { id: i.access.id },
      data: {
        status: "ACTIVE",
        passwordHash: hashPassword(password),
        failedLogins: 0,
        lockedUntil: null,
      },
    });
    await tx.portalInvite.update({ where: { id: i.id }, data: { consumedAt: new Date() } });
    const session = await createSession(tx, i.access);
    await portalEvent(
      tx,
      { practiceId: i.access.practiceId, patientId: p.id },
      "ACCESS_ACTIVATED",
      {},
      `portal:${i.access.id}`,
      `${p.firstName} ${p.lastName}`,
    );
    return { token: session, loginId: i.access.loginId };
  })();
}
export async function loginPortal(loginId: string, password: string) {
  assertSyntheticMode();
  z.string().max(100).parse(loginId);
  z.string().max(128).parse(password);
  const a = await db.portalAccess.findUnique({ where: { loginId: loginId.trim() } });
  const valid = checkPassword(
    password,
    a?.passwordHash || "00000000000000000000000000000000:" + "00".repeat(64),
  );
  if (!a) throw new Error("Unable to sign in. Check your access ID or contact the practice.");
  const result = await inPractice(a.practiceId, async (tx) => {
    const p = await patientLock(tx, a, a.patientId);
    await tx.$queryRaw`SELECT id FROM "PortalAccess" WHERE id=${a.id} FOR UPDATE`;
    const current = await tx.portalAccess.findUniqueOrThrow({ where: { id: a.id } });
    if (
      current.status !== "ACTIVE" ||
      current.passwordHash !== a.passwordHash ||
      current.identityVersion !== p.demographicsVersion ||
      (current.lockedUntil && current.lockedUntil > new Date())
    )
      return null;
    if (!valid) {
      await tx.portalAccess.update({
        where: { id: a.id },
        data: {
          failedLogins: { increment: 1 },
          lockedUntil: current.failedLogins >= 4 ? new Date(Date.now() + 15 * 60000) : null,
        },
      });
      await portalEvent(
        tx,
        { practiceId: a.practiceId, patientId: p.id },
        "SIGN_IN_FAILED",
        {},
        `portal:${a.id}`,
        "Patient portal",
      );
      return null;
    }
    await tx.portalAccess.update({
      where: { id: a.id },
      data: { failedLogins: 0, lockedUntil: null },
    });
    const token = await createSession(tx, current);
    await portalEvent(
      tx,
      { practiceId: a.practiceId, patientId: p.id },
      "SIGNED_IN",
      {},
      `portal:${a.id}`,
      `${p.firstName} ${p.lastName}`,
    );
    return token;
  });
  if (!result) throw new Error("Unable to sign in. Check your access ID or contact the practice.");
  return result;
}
export async function resolvePortalSession(token: string): Promise<PortalContext> {
  assertSyntheticMode();
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("Portal session unavailable.");
  const s = await db.portalSession.findUnique({
    where: { id: tokenHash(token) },
    include: { access: true },
  });
  if (
    !s ||
    s.expiresAt <= new Date() ||
    s.access.status !== "ACTIVE" ||
    s.accessVersion !== s.access.version
  )
    throw new Error("Portal session unavailable.");
  return inPractice(s.access.practiceId, async (tx) => {
    const p = await tx.patient.findFirst({
        where: { practiceId: s.access.practiceId, id: s.access.patientId },
        select: { firstName: true, lastName: true, demographicsVersion: true, dateOfBirth: true },
      }),
      practice = await tx.practice.findUniqueOrThrow({ where: { id: s.access.practiceId } });
    if (
      !p ||
      p.demographicsVersion !== s.access.identityVersion ||
      !adult(p.dateOfBirth, todayKey(practice.timezone))
    )
      throw new Error("Portal access needs practice verification.");
    return {
      accessId: s.access.id,
      accessVersion: s.accessVersion,
      sessionId: s.id,
      practiceId: practice.id,
      patientId: s.access.patientId,
      practiceName: practice.name,
      address: practice.address,
      timezone: practice.timezone,
      name: `${p.firstName} ${p.lastName}`,
    };
  });
}
export async function inPortal<T>(
  ctx: PortalContext,
  run: (tx: Tx, p: Awaited<ReturnType<typeof patientLock>>) => Promise<T>,
) {
  return inPractice(ctx.practiceId, (tx) => inPortalTx(tx, ctx, run));
}
export async function inPortalTx<T>(
  tx: Tx,
  ctx: PortalContext,
  run: (tx: Tx, p: Awaited<ReturnType<typeof patientLock>>) => Promise<T>,
) {
  return (async () => {
    await tx.$executeRaw`SELECT set_config('app.portal_patient_id',${ctx.patientId},true)`;
    const p = await patientLock(tx, ctx, ctx.patientId),
      s = await tx.portalSession.findUnique({
        where: { id: ctx.sessionId },
        include: { access: true },
      });
    if (
      !s ||
      s.expiresAt <= new Date() ||
      s.accessId !== ctx.accessId ||
      s.access.patientId !== p.id ||
      s.access.practiceId !== ctx.practiceId ||
      s.access.status !== "ACTIVE" ||
      s.access.version !== ctx.accessVersion ||
      s.accessVersion !== ctx.accessVersion ||
      s.access.identityVersion !== p.demographicsVersion
    )
      throw new Error("Portal session unavailable. Sign in again or contact the practice.");
    return run(tx, p);
  })();
}
export async function setPortalCookie(token: string) {
  (await cookies()).set("iris_portal_session", token, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.APP_ORIGIN?.startsWith("https://") || false,
    path: "/",
    maxAge: 3600,
  });
}
export async function portalContext() {
  const token = (await cookies()).get("iris_portal_session")?.value;
  if (!token) redirect("/portal/login");
  try {
    return await resolvePortalSession(token);
  } catch {
    redirect("/portal/login?error=access");
  }
}
export async function logoutPortal(token: string) {
  await db.portalSession.deleteMany({ where: { id: tokenHash(token) } });
}
export async function clearPortalCookie() {
  const jar = await cookies(),
    token = jar.get("iris_portal_session")?.value;
  if (token) await logoutPortal(token);
  jar.delete("iris_portal_session");
}
