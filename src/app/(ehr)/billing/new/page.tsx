import { context, can } from "@/lib/auth";
import { inPractice } from "@/lib/db";
import { NoAccess, PageHeading } from "@/components/ui";
import { NewInvoice } from "@/components/billing-editor";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ patient?: string }>;
}) {
  const ctx = await context();
  if (!can(ctx, "billing")) return <NoAccess />;
  const id = (await searchParams).patient;
  const patient = id
    ? await inPractice(ctx.practiceId, (tx) =>
        tx.patient.findFirst({
          where: { id, practiceId: ctx.practiceId },
          select: {
            id: true,
            firstName: true,
            lastName: true,
            mrn: true,
            dateOfBirth: true,
            phone: true,
            email: true,
          },
        }),
      )
    : null;
  return (
    <>
      <PageHeading
        title="New invoice"
        description="Choose a patient to start a charge review. No charges are posted until the invoice is reviewed and issued."
      />
      <NewInvoice
        initial={
          patient
            ? { ...patient, dateOfBirth: patient.dateOfBirth.toISOString().slice(0, 10) }
            : null
        }
      />
    </>
  );
}
