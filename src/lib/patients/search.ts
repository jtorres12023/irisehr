import { Prisma } from "@prisma/client";
import { daySchema } from "../scheduling/calendar";

export type PatientSearchRow = {
  id: string;
  firstName: string;
  lastName: string;
  mrn: string;
  dateOfBirth: Date;
  phone: string;
};
export const normalizePatientQuery = (value: string) => value.trim().slice(0, 100);
const contains = (value: string) => `%${value.replace(/[\\%_]/g, "\\$&")}%`;

/** Shared matching only. Callers retain their own authorization, projection and limits. */
export function patientSearchWhere(
  practiceId: string,
  query: string,
  includeBirthDate = false,
): Prisma.Sql {
  const q = normalizePatientQuery(query);
  if (!q) return Prisma.sql`"practiceId"=${practiceId}`;
  const words = q.replace(/,/g, " ").split(/\s+/).filter(Boolean);
  const digits = q.replace(/\D/g, "");
  const alternatives: Prisma.Sql[] = [
    Prisma.sql`mrn ILIKE ${contains(q)}`,
    Prisma.sql`phone ILIKE ${contains(q)}`,
  ];
  if (words.length)
    alternatives.push(
      Prisma.sql`(${Prisma.join(
        words.map(
          (word) =>
            Prisma.sql`("firstName" ILIKE ${contains(word)} OR "lastName" ILIKE ${contains(word)})`,
        ),
        " AND ",
      )})`,
    );
  if (digits.length >= 4)
    alternatives.push(Prisma.sql`regexp_replace(phone,'[^0-9]','','g') LIKE ${contains(digits)}`);
  if (includeBirthDate && daySchema.safeParse(q).success)
    alternatives.push(Prisma.sql`"dateOfBirth"=${q}::date`);
  return Prisma.sql`"practiceId"=${practiceId} AND (${Prisma.join(alternatives, " OR ")})`;
}
