import type { Tx } from "../db";
import type { Context } from "../auth";
export async function assertWorkStaff(tx: Tx, ctx: Context) {
  const m = await tx.membership.findFirst({
    where: { practiceId: ctx.practiceId, userId: ctx.userId, active: true, user: { active: true } },
  });
  if (!m || !m.roles.length || [...ctx.roles].sort().join() !== [...m.roles].sort().join())
    throw new Error("Your practice access changed. Sign in again.");
}
