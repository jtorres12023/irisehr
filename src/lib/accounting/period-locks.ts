import type { Tx } from "../db";
import type { Context } from "../auth";
export async function periodLockMessage(tx: Tx, ctx: Context, date: string, recordedAt?: string) {
  const instant = recordedAt || null;
  const rows = await tx.$queryRaw<
    { periodId: string }[]
  >`SELECT "periodId" FROM "AccountingPeriodLock" WHERE "practiceId"=${ctx.practiceId} AND ((${date} BETWEEN "from" AND through) OR ((${instant}::timestamptz AT TIME ZONE 'UTC') IS NOT NULL AND (${instant}::timestamptz AT TIME ZONE 'UTC') >= (("from"||' 00:00:00')::timestamp AT TIME ZONE timezone) AT TIME ZONE 'UTC' AND (${instant}::timestamptz AT TIME ZONE 'UTC') < (((through::date+1)::text||' 00:00:00')::timestamp AT TIME ZONE timezone) AT TIME ZONE 'UTC')) LIMIT 1`;
  return rows.length
    ? "Accounting period is closed. Reopen it with a reviewed reason before changing dated accounting evidence."
    : null;
}
export async function assertPeriodOpen(tx: Tx, ctx: Context, date: string, recordedAt?: string) {
  const message = await periodLockMessage(tx, ctx, date, recordedAt);
  if (message) throw new Error(message);
}

export async function assertDatesOpen(tx: Tx, ctx: Context, dates: string[]) {
  const locks = await tx.accountingPeriodLock.findMany({
    where: { practiceId: ctx.practiceId },
    select: { from: true, through: true },
  });
  if (dates.some((d) => locks.some((l) => d >= l.from && d <= l.through)))
    throw new Error(
      "Statement evidence belongs to a closed accounting period. Reopen that period before changing it.",
    );
}
