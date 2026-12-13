import { createHash } from "node:crypto";
import type { Prescription, PrescriptionRelease } from "@prisma/client";
import { authorize, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { assertWorkStaff } from "../work/access";

export async function rxAccess(
  tx: Tx,
  ctx: Context,
  permission: "sign" | "patients" | "readChart" = "readChart",
) {
  await authorize(ctx, permission);
  await assertWorkStaff(tx, ctx);
  const [scope] = await tx.$queryRaw<
    { portal: string | null }[]
  >`SELECT current_setting('app.portal_patient_id',true) AS portal`;
  if (scope?.portal) throw new Error("Staff access is required.");
  await tx.$executeRaw`SELECT set_config('app.rx_actor_id',${ctx.userId},true)`;
}
export async function lockPrescription(tx: Tx, practiceId: string, id: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${practiceId + ":rx:" + id}))`;
}
// Canonical key order makes evidence stable after a JSONB round-trip.
export function fingerprint(value: unknown): string {
  const canonical = (v: unknown): unknown =>
    v instanceof Date
      ? v.toISOString()
      : Array.isArray(v)
        ? v.map(canonical)
        : v && typeof v === "object"
          ? Object.fromEntries(
              Object.entries(v)
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([k, x]) => [k, canonical(x)]),
            )
          : v;
  return createHash("sha256")
    .update(JSON.stringify(canonical(value)))
    .digest("hex");
}
export function prescriptionBasis(rx: Prescription & { release: PrescriptionRelease | null }) {
  return fingerprint(rx);
}
export async function prescriptionStates(
  tx: Tx,
  ctx: Context,
  rows: { id: string; expiresAt: Date }[],
) {
  await rxAccess(tx, ctx, "patients");
  const dispositions = await tx.prescriptionDisposition.findMany({
    where: { practiceId: ctx.practiceId, prescriptionId: { in: rows.map((r) => r.id) } },
  });
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: ctx.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  return Object.fromEntries(
    rows.map((rx) => {
      const d = dispositions.find((d) => d.prescriptionId === rx.id);
      return [
        rx.id,
        d
          ? d.kind === "VOID"
            ? "VOIDED"
            : "SUPERSEDED"
          : rx.expiresAt.toISOString().slice(0, 10) < today
            ? "EXPIRED"
            : "CURRENT",
      ];
    }),
  ) as Record<string, "CURRENT" | "EXPIRED" | "VOIDED" | "SUPERSEDED">;
}
export async function prescriptionHistory(tx: Tx, ctx: Context, patientId: string) {
  await rxAccess(tx, ctx);
  return tx.prescriptionCorrection.findMany({
    where: { practiceId: ctx.practiceId, patientId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}
export async function patientPrescriptionRecord(ctx: Context, patientId: string) {
  return inPractice(ctx.practiceId, async (tx) => {
    await rxAccess(tx, ctx);
    const rows = await tx.prescription.findMany({
      where: { practiceId: ctx.practiceId, patientId },
      include: { release: true },
    });
    return {
      schemaVersion: 1,
      timeBasis: "UTC; expiration is inclusive in the clinic timezone",
      states: await prescriptionStates(tx, ctx, rows),
      corrections: await prescriptionHistory(tx, ctx, patientId),
    };
  });
}
