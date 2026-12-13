import type { Tx } from "../db";
import type { Context } from "../auth";
export async function appointmentActor(
  tx: Tx,
  ctx: Context,
  kind: string,
  reason: string,
  key = "",
  fingerprint = "",
) {
  await tx.$executeRaw`SELECT set_config('app.appointment_actor',${ctx.userId},true),set_config('app.appointment_name',${ctx.name},true),set_config('app.appointment_kind',${kind},true),set_config('app.appointment_reason',${reason},true),set_config('app.appointment_key',${key},true),set_config('app.appointment_fingerprint',${fingerprint},true)`;
}
/** Canonical projection of older UTC snapshots which omitted a zone suffix. Originals stay intact. */
export function appointmentSnapshot(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = { ...(value as Record<string, unknown>) };
  for (const key of ["startsAt", "endsAt", "confirmedAt"]) {
    const v = row[key];
    if (typeof v === "string") {
      const date = new Date(/[zZ]$|[+-]\d\d:\d\d$/.test(v) ? v : v + "Z");
      if (Number.isFinite(+date)) row[key] = date.toISOString();
    }
  }
  return row;
}
export async function lockAppointmentPatient(tx: Tx, ctx: Context, id: string) {
  const a = await tx.appointment.findFirst({
    where: { id, practiceId: ctx.practiceId },
    select: { patientId: true },
  });
  if (!a) throw new Error("Appointment not found.");
  await tx.$queryRaw`SELECT id FROM "Patient" WHERE id=${a.patientId} AND "practiceId"=${ctx.practiceId} FOR NO KEY UPDATE`;
}
