import Link from "next/link";
import { notFound } from "next/navigation";
import { context, can } from "@/lib/auth";
import { todayKey } from "@/lib/format";
import { insuranceWorkspace } from "@/lib/insurance/service";
import { InsuranceWorkspace } from "@/components/insurance-workspace";
import { PageHeading, NoAccess } from "@/components/ui";
export default async function PatientInsurance({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ appointment?: string }>;
}) {
  const ctx = await context();
  if (!can(ctx, "readInsurance")) return <NoAccess />;
  const { id } = await params,
    { appointment } = await searchParams;
  const data = await insuranceWorkspace(ctx, id, appointment).catch((e) => {
    if (e.message.includes("not found")) return null;
    throw e;
  });
  if (!data) notFound();
  return (
    <div className="clinical-workspace">
      <PageHeading
        eyebrow={`${data.patient.mrn} · DOB ${data.patient.dateOfBirth}`}
        title={`${data.patient.firstName} ${data.patient.lastName}`}
        description="Insurance preparation"
        action={
          <div className="button-group">
            <Link href={`/patients/${id}`} className="button secondary">
              Patient record
            </Link>
            <Link href="/insurance" className="button secondary">
              Insurance preparation
            </Link>
          </div>
        }
      />
      <InsuranceWorkspace
        initial={data}
        canEdit={can(ctx, "insurance")}
        timezone={ctx.timezone}
        today={todayKey(ctx.timezone)}
      />
    </div>
  );
}
