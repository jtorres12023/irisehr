import "../support/environment";
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { makeClient } from "../../../src/lib/client";
import { db } from "../../../src/lib/db";
import { hashPassword } from "../../../src/lib/password";
import { opticalFixture } from "../../helpers/optical-fixture";
import { saveOpticalQuote, actOptical, opticalDetail } from "../../../src/lib/optical/service";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
try {
  const mode = process.argv[2] ?? "",
    f = await opticalFixture(owner, mode === "competing" ? "1" : "5");
  for (const c of [f.ctx, f.desk, f.technician])
    await owner.user.update({
      where: { id: c.userId },
      data: { passwordHash: hashPassword(process.env.SEED_PASSWORD!) },
    });
  let id = "",
    otherId = "";
  if (mode) {
    id = (await saveOpticalQuote(f.desk, f.input)).id;
    if (mode === "competing")
      otherId = (await saveOpticalQuote(f.desk, { ...f.input, operationKey: randomUUID() })).id;
    if (mode === "delivered")
      for (const kind of ["ISSUE", "READY", "DELIVERED"]) {
        const s = await opticalDetail(f.ctx, id);
        await actOptical(f.desk, {
          id,
          version: s.order.version,
          basisFingerprint: s.basisFingerprint,
          kind,
          reference: "SYNTHETIC-REF",
          restockLineIds: [],
          operationKey: randomUUID(),
          reason: "Synthetic fixture order stage",
          reviewed: true,
        });
      }
  }
  const patient = await owner.patient.findUniqueOrThrow({ where: { id: f.patientId } });
  console.log(
    JSON.stringify({
      doctor: f.ctx.email,
      desk: f.desk.email,
      technician: f.technician.email,
      patientId: f.patientId,
      mrn: patient.mrn,
      prescriptionId: f.prescriptionId,
      scheduleId: f.scheduleId,
      services: f.services,
      stockId: f.stockId,
      itemId: f.itemId,
      id,
      otherId,
    }),
  );
} finally {
  await owner.$disconnect();
  await db.$disconnect();
}
