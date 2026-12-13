import "../support/environment";
import "dotenv/config";
import { makeClient } from "../../../src/lib/client";
import { db } from "../../../src/lib/db";
import { hashPassword } from "../../../src/lib/password";
import { orderFixture } from "../../helpers/order-fixture";
import {
  createClinicalOrder,
  clinicalOrderWorkspace,
  mutateClinicalOrder,
} from "../../../src/lib/orders/service";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
try {
  const f = await orderFixture(owner);
  for (const c of [f.doctor, f.technician, f.desk])
    await owner.user.update({
      where: { id: c.userId },
      data: { passwordHash: hashPassword(process.env.SEED_PASSWORD!) },
    });
  const q = await createClinicalOrder(f.doctor, f.input),
    w = await clinicalOrderWorkspace(f.doctor, f.patientId, { order: q.id });
  await mutateClinicalOrder(f.technician, "RESULT_ADDED", {
    patientId: f.patientId,
    orderId: q.id,
    version: w.selected!.order.version,
    basisFingerprint: w.selected!.basisFingerprint,
    title: "Synthetic initial receipt",
    text: "Original manually entered result evidence",
    sourceLabel: "Synthetic internal test",
    observedOn: "",
    documentId: "",
    documentBasis: "",
    ...f.review(),
  });
  const p = await owner.patient.findUniqueOrThrow({ where: { id: f.patientId } });
  console.log(
    JSON.stringify({
      patientId: f.patientId,
      mrn: p.mrn,
      orderId: q.id,
      doctor: f.doctor.email,
      technician: f.technician.email,
      techId: f.technician.userId,
      desk: f.desk.email,
    }),
  );
} finally {
  await owner.$disconnect();
  await db.$disconnect();
}
