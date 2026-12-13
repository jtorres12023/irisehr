import { birthDate, date } from "../format";
export function clinicalVisitAt(e: {
  clinicalOn?: Date | string | null;
  createdAt: Date | string;
}) {
  return e.clinicalOn
    ? new Date(e.clinicalOn).toISOString().slice(0, 10) + "T12:00:00.000Z"
    : new Date(e.createdAt).toISOString();
}
export function clinicalVisitLabel(
  e: { clinicalOn?: Date | string | null; createdAt: Date | string },
  timezone = "America/Boise",
) {
  return e.clinicalOn ? birthDate(e.clinicalOn) : date(e.createdAt, timezone);
}
export function importedClinical(e: { demoImport?: unknown }) {
  const p = e.demoImport;
  return (
    !!p &&
    typeof p === "object" &&
    !Array.isArray(p) &&
    (p as Record<string, unknown>).kind === "AUTOMATED_FICTIONAL"
  );
}
