import { Prisma } from "@prisma/client";
import { audit, authorize, type Context } from "../auth";
import { inPractice } from "../db";
import { normalizePatientQuery, patientSearchWhere, type PatientSearchRow } from "./search";

export async function patientDirectory(ctx: Context, input: { q?: string; page?: string } = {}) {
  await authorize(ctx, "patients");
  const q = normalizePatientQuery(input.q || "");
  const requestedPage = Math.max(1, Math.min(10000, Math.floor(Number(input.page) || 1)));
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      const where = patientSearchWhere(ctx.practiceId, q);
      const [totals] = await tx.$queryRaw<{ count: number }[]>(
        Prisma.sql`SELECT COUNT(*)::integer AS count FROM "Patient" WHERE ${where}`,
      );
      const count = totals.count;
      const page = Math.min(requestedPage, Math.max(1, Math.ceil(count / 25)));
      const patients = await tx.$queryRaw<PatientSearchRow[]>(
        Prisma.sql`SELECT id,"firstName","lastName",mrn,"dateOfBirth",phone FROM "Patient" WHERE ${where} ORDER BY "lastName","firstName",id OFFSET ${(page - 1) * 25} LIMIT 25`,
      );
      await audit(tx, ctx, "PATIENT_DIRECTORY_VIEWED", "Practice", ctx.practiceId, {
        results: patients.length,
      });
      return { q, page, patients, count };
    },
    { isolationLevel: "RepeatableRead" },
  );
}
