import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Role } from "@prisma/client";
import { db, assertSyntheticMode, inPractice, type Tx } from "./db";
import { checkPassword } from "./password";

export type Context = {
  userId: string;
  name: string;
  email: string;
  practiceId: string;
  practiceName: string;
  address: string;
  timezone: string;
  roles: Role[];
};
export const permissions = {
  clinicalMessaging: ["TECHNICIAN", "OPTOMETRIST"],
  clinicalReply: ["OPTOMETRIST"],
  accounting: ["ADMIN"],
  reports: ["ADMIN", "FRONT_DESK", "TECHNICIAN", "OPTOMETRIST"],
  inventoryRead: ["ADMIN", "FRONT_DESK", "TECHNICIAN", "OPTOMETRIST"],
  inventoryManage: ["ADMIN"],
  portalManage: ["ADMIN", "FRONT_DESK", "OPTOMETRIST"],
  collections: ["ADMIN", "FRONT_DESK", "OPTOMETRIST"],
  remittances: ["ADMIN", "FRONT_DESK", "OPTOMETRIST"],
  claims: ["ADMIN", "FRONT_DESK", "OPTOMETRIST"],
  billing: ["ADMIN", "FRONT_DESK", "OPTOMETRIST"],
  billingAdjust: ["ADMIN"],
  billingCatalog: ["ADMIN"],
  insurance: ["ADMIN", "FRONT_DESK", "OPTOMETRIST"],
  readInsurance: ["ADMIN", "FRONT_DESK", "TECHNICIAN", "OPTOMETRIST"],
  patients: ["ADMIN", "FRONT_DESK", "TECHNICIAN", "OPTOMETRIST"],
  readSchedule: ["ADMIN", "FRONT_DESK", "TECHNICIAN", "OPTOMETRIST"],
  schedule: ["ADMIN", "FRONT_DESK", "OPTOMETRIST"],
  chart: ["TECHNICIAN", "OPTOMETRIST"],
  readChart: ["TECHNICIAN", "OPTOMETRIST"],
  sign: ["OPTOMETRIST"],
  audit: ["ADMIN"],
  settings: ["ADMIN"],
} satisfies Record<string, Role[]>;
export type Permission = keyof typeof permissions;
export function can(ctx: Pick<Context, "roles">, permission: Permission) {
  return ctx.roles.some((role) => (permissions[permission] as Role[]).includes(role));
}
const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");
const cookieOptions = () => ({
  httpOnly: true,
  sameSite: "strict" as const,
  secure: process.env.APP_ORIGIN?.startsWith("https://") ?? false,
  path: "/",
  maxAge: 8 * 60 * 60,
});

export async function login(email: string, password: string) {
  assertSyntheticMode();
  const user = await db.user.findUnique({ where: { email: email.toLowerCase() } });
  // Hash even for unknown accounts to avoid a cheap account-existence timing signal.
  const valid = checkPassword(
    password,
    user?.passwordHash ?? "00000000000000000000000000000000:" + "00".repeat(64),
  );
  if (!user || !user.active || (user.lockedUntil && user.lockedUntil > new Date()))
    throw new Error("Unable to sign in. Check your credentials or try again later.");
  if (!valid) {
    await db.user.update({
      where: { id: user.id },
      data: {
        failedLogins: { increment: 1 },
        lockedUntil: user.failedLogins >= 4 ? new Date(Date.now() + 15 * 60 * 1000) : null,
      },
    });
    throw new Error("Unable to sign in. Check your credentials or try again later.");
  }
  await db.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null } });
  const token = randomBytes(32).toString("hex");
  await db.session.create({
    data: {
      id: tokenHash(token),
      userId: user.id,
      expiresAt: new Date(Date.now() + 8 * 60 * 60 * 1000),
    },
  });
  (await cookies()).set("iris_session", token, cookieOptions());
}

export async function logout() {
  const jar = await cookies();
  const token = jar.get("iris_session")?.value;
  if (token) await db.session.deleteMany({ where: { id: tokenHash(token) } });
  jar.delete("iris_session");
  jar.delete("iris_practice");
}

export async function context(options: { allowTimeClockOnly?: boolean } = {}): Promise<Context> {
  assertSyntheticMode();
  const jar = await cookies();
  const token = jar.get("iris_session")?.value;
  if (!token) redirect("/login");
  const session = await db.session.findUnique({
    where: { id: tokenHash(token) },
    include: {
      user: {
        include: {
          memberships: {
            where: { active: true },
            include: { practice: true },
            orderBy: { practiceId: "asc" },
          },
        },
      },
    },
  });
  if (!session || session.expiresAt < new Date() || !session.user.active) redirect("/login");
  const memberships = session.user.memberships;
  const selected =
    memberships.find((m) => m.practiceId === jar.get("iris_practice")?.value) ?? memberships[0];
  if (!selected) redirect("/login?error=no-access");
  // Empty-role staff accounts may enter only the explicitly opted-in personal clock surfaces.
  if (!selected.roles.length && !options.allowTimeClockOnly) redirect("/time-clock");
  return {
    userId: session.userId,
    name: session.user.name,
    email: session.user.email,
    practiceId: selected.practiceId,
    practiceName: selected.practice.name,
    address: selected.practice.address,
    timezone: selected.practice.timezone,
    roles: selected.roles,
  };
}

export async function audit(
  tx: Tx,
  ctx: Context,
  action: string,
  entityType: string,
  entityId: string,
  detail: Record<string, string | number | boolean> = {},
) {
  await tx.auditEvent.create({
    data: {
      practiceId: ctx.practiceId,
      actorId: ctx.userId,
      actorName: ctx.name,
      action,
      entityType,
      entityId,
      detail,
    },
  });
}

export async function authorize(ctx: Context, permission: Permission) {
  if (can(ctx, permission)) return;
  await inPractice(ctx.practiceId, (tx) =>
    audit(tx, ctx, "ACCESS_DENIED", "Permission", permission),
  );
  throw new Error("Your role does not permit this action.");
}
