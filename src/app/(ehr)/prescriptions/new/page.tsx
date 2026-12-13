import { inPractice } from "@/lib/db";
import { notFound } from "next/navigation";
import type { Findings } from "@/lib/clinical";
import { context, can } from "@/lib/auth";
import { schedulingOptions } from "@/lib/queries";
import { PageHeading, NoAccess } from "@/components/ui";
import { PrescriptionForm } from "@/components/forms";
export default async function NewPrescription({
  searchParams,
}: {
  searchParams: Promise<{ patient?: string; encounter?: string }>;
}) {
  const ctx = await context();
  if (!can(ctx, "sign")) return <NoAccess />;
  const options = await schedulingOptions(ctx);
  const params = await searchParams;
  const exam = params.encounter
    ? await inPractice(ctx.practiceId, (tx) =>
        tx.encounter.findFirst({
          where: {
            id: params.encounter,
            practiceId: ctx.practiceId,
            ...(params.patient ? { patientId: params.patient } : {}),
          },
        }),
      )
    : null;
  if (params.encounter && !exam) notFound();
  const source = exam
    ? {
        encounterId: exam.id,
        patientId: exam.patientId,
        version: exam.version,
        status: exam.status,
        findings: exam.findings as Findings,
        savedAt: exam.createdAt.toISOString(),
      }
    : undefined;
  return (
    <>
      <PageHeading
        eyebrow="FINAL PRESCRIPTION"
        title="A prescription, ready to release."
        description="Complete the fitting or examination before issuing. Paper delivery is the supported release method."
      />
      <section className="card padded narrow">
        {source && (
          <p className="muted">
            Spectacle prescription from this exam. Use the patient chart for a separate contact lens
            prescription.
          </p>
        )}
        <PrescriptionForm
          patients={options.patients}
          patientId={source?.patientId || params.patient}
          examSource={source}
        />
      </section>
    </>
  );
}
