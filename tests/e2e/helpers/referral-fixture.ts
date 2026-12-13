import "../support/environment";
import "dotenv/config";
import { PDFDocument } from "pdf-lib";
import { makeClient } from "../../../src/lib/client";
import { db } from "../../../src/lib/db";
import { hashPassword } from "../../../src/lib/password";
import { referralFixture } from "../../helpers/referral-fixture";
import { createReferral } from "../../../src/lib/referrals/service";
import { storeDocument } from "../../../src/lib/documents";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
try {
  const f = await referralFixture(owner);
  for (const c of [f.doctor, f.technician, f.desk])
    await owner.user.update({
      where: { id: c.userId },
      data: { passwordHash: hashPassword(process.env.SEED_PASSWORD!) },
    });
  const docIds = [];
  for (const name of ["Synthetic selected clinical report.pdf", "Synthetic outside response.pdf"]) {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    const d = await storeDocument(
      f.doctor,
      f.patientId,
      new File([new Uint8Array(await pdf.save())], name, { type: "application/pdf" }),
    );
    // Synthetic fixture only. Real documents stay quarantined until the existing scanner clears them.
    await owner.document.update({ where: { id: d.id }, data: { status: "CLEAN" } });
    docIds.push(d.id);
  }
  const id = process.argv[2] ? (await createReferral(f.doctor, f.referralInput)).id : "",
    p = await owner.patient.findUniqueOrThrow({ where: { id: f.patientId } });
  console.log(
    JSON.stringify({
      patientId: f.patientId,
      mrn: p.mrn,
      encounterId: f.encounterId,
      referralId: id,
      catalogId: f.referralCatalogId,
      documentId: docIds[0],
      responseDocumentId: docIds[1],
      doctor: f.doctor.email,
      technician: f.technician.email,
      desk: f.desk.email,
    }),
  );
} finally {
  await owner.$disconnect();
  await db.$disconnect();
}
