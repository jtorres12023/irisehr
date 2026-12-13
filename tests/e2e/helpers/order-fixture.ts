import "../support/environment";
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import { makeClient } from "../../../src/lib/client";
import { db } from "../../../src/lib/db";
import { hashPassword } from "../../../src/lib/password";
import { orderFixture } from "../../helpers/order-fixture";
import { createClinicalOrder } from "../../../src/lib/orders/service";
import { storeDocument } from "../../../src/lib/documents";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
try {
  const f = await orderFixture(owner);
  for (const c of [f.doctor, f.technician, f.desk])
    await owner.user.update({
      where: { id: c.userId },
      data: { passwordHash: hashPassword(process.env.SEED_PASSWORD!) },
    });
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const d = await storeDocument(
    f.doctor,
    f.patientId,
    new File([new Uint8Array(await pdf.save())], "Synthetic result.pdf", {
      type: "application/pdf",
    }),
  );
  // Synthetic browser fixture only; real uploads remain quarantined until the scanner marks them clean.
  await owner.document.update({ where: { id: d.id }, data: { status: "CLEAN" } });
  let orderId = "";
  if (process.argv[2])
    orderId = (await createClinicalOrder(f.doctor, { ...f.input, operationKey: randomUUID() })).id;
  console.log(
    JSON.stringify({
      patientId: f.patientId,
      encounterId: f.encounterId,
      catalogId: f.catalogId,
      documentId: d.id,
      doctor: f.doctor.email,
      technician: f.technician.email,
      desk: f.desk.email,
      orderId,
    }),
  );
} finally {
  await owner.$disconnect();
  await db.$disconnect();
}
