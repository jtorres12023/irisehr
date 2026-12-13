import { inPractice, type Tx } from "../db";
import type { Context } from "../auth";
import { change, changeTx } from "./review-service";
import { overtimePolicyInput } from "./overtime-contract";
export async function saveOvertimePolicy(ctx: Context, input: unknown) {
  return inPractice(ctx.practiceId, (tx) => saveOvertimePolicyTx(tx, ctx, input));
}
export async function saveOvertimePolicyTx(tx: Tx, ctx: Context, input: unknown) {
  const d = overtimePolicyInput.parse(input);
  return changeTx(
    tx,
    ctx,
    "PAY_HOUR_POLICY",
    d,
    d.userId,
    async (tx, now) => {
      const profile = await tx.staffProfile.findFirst({
        where: { practiceId: ctx.practiceId, userId: d.userId },
      });
      const member = await tx.membership.findFirst({
        where: {
          practiceId: ctx.practiceId,
          userId: d.userId,
          active: true,
          user: { active: true },
        },
      });
      if (!profile?.active || !member)
        throw new Error("Choose an active employee linked to this practice.");
      const latest = await tx.timePayPolicy.findFirst({
        where: { practiceId: ctx.practiceId, userId: d.userId },
        orderBy: { version: "desc" },
      });
      if ((latest?.version || 0) !== d.version)
        throw new Error("Pay-hour policy changed. Reload and review the latest version.");
      const p = await tx.timePayPolicy.create({
        data: {
          practiceId: ctx.practiceId,
          userId: d.userId,
          version: d.version + 1,
          effectiveAt: new Date(d.effectiveAt),
          anchorAt: new Date(d.anchorAt),
          timezone: d.timezone,
          employerName: d.employerName,
          scopeConfirmed: d.scopeConfirmed,
          locationIds: d.locationIds,
          eligibility: d.eligibility,
          breakTreatment: d.breakTreatment,
          warningHours: d.warningHours,
          actorId: ctx.userId,
          actorName: ctx.name,
          reason: d.reason,
          createdAt: new Date(now),
        },
      });
      return { id: p.id, snapshot: { before: latest, after: p } };
    },
    true,
  ).catch((e) => {
    if (e instanceof Error && e.message.includes("Reopen the approved timesheet"))
      throw new Error(
        "Reopen approved timesheets and their dependent workweeks before changing this policy.",
      );
    const messages = [
      "Policy must start at an explicit fixed 168-hour workweek boundary",
      "Policy changes must preserve complete prior workweeks",
      "Policy changes must preserve complete later workweeks",
      "Choose unique locations within this practice",
    ];
    const message = e instanceof Error ? messages.find((m) => e.message.includes(m)) : undefined;
    if (message) throw new Error(message + ".");
    throw e;
  });
}
