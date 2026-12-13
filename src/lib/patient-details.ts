import { patientSchema } from "./clinical";
export const patientDetailsSchema = patientSchema
  .pick({
    firstName: true,
    lastName: true,
    dateOfBirth: true,
    phone: true,
    email: true,
    guardian: true,
    insurance: true,
  })
  .strict();
export const detailLabels = {
  firstName: "First name",
  lastName: "Last name",
  dateOfBirth: "Date of birth",
  phone: "Phone",
  email: "Email",
  guardian: "Guardian",
  insurance: "Legacy insurance note",
} as const;
export type PatientDetails = import("zod").infer<typeof patientDetailsSchema>;
export function detailsFromPatient(
  patient: Omit<PatientDetails, "dateOfBirth"> & { dateOfBirth: Date | string },
): PatientDetails {
  return Object.fromEntries(
    Object.keys(detailLabels).map((key) => [
      key,
      key === "dateOfBirth"
        ? new Date(patient.dateOfBirth).toISOString().slice(0, 10)
        : patient[key as keyof PatientDetails],
    ]),
  ) as PatientDetails;
}
