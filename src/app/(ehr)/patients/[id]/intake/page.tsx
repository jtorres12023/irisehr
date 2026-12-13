import { context, can } from "@/lib/auth";
import { intakeWorkspace } from "@/lib/intake/service";
import { IntakeStaff } from "@/components/intake-staff";
import { PageHeading, NoAccess } from "@/components/ui";
import { birthDate } from "@/lib/format";
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ submission?: string; field?: string }>;
}) {
  const ctx = await context();
  if (!can(ctx, "patients")) return <NoAccess />;
  const { id } = await params,
    q = await searchParams;
  const w = await intakeWorkspace(ctx, id, q.submission).catch((e) => {
    if (e.message === "Intake submission unavailable for this patient and role.") return null;
    throw e;
  });
  if (!w) return <NoAccess />;
  return (
    <>
      <PageHeading
        eyebrow="Patient intake reconciliation"
        title={`${w.patient.firstName} ${w.patient.lastName}`}
        description={`${w.patient.mrn} · DOB ${birthDate(w.patient.dateOfBirth)}`}
      />
      <IntakeStaff w={w} field={q.field} />
    </>
  );
}
