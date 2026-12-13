import Link from "next/link";
import { context, can } from "@/lib/auth";
import { birthDate } from "@/lib/format";
import { opticalQuoteOptions } from "@/lib/optical/service";
import { PageHeading, NoAccess } from "@/components/ui";
import { OpticalQuoteEditor, OpticalPatientPicker } from "@/components/optical-editor";
export default async function NewQuote({
  searchParams,
}: {
  searchParams: Promise<{
    patient?: string;
    edit?: string;
    remake?: string;
    prescription?: string;
  }>;
}) {
  const ctx = await context();
  if (!can(ctx, "billing")) return <NoAccess />;
  const q = await searchParams;
  if (!q.patient)
    return (
      <>
        <PageHeading title="New optical quote" />
        <OpticalPatientPicker />
      </>
    );
  const w = await opticalQuoteOptions(ctx, q.patient, q.edit ?? "", q.remake ?? "");
  return (
    <div className="clinical-workspace optical-workspace stack">
      <PageHeading
        eyebrow="UNBILLED OPTICAL QUOTE"
        title={`${w.patient.firstName} ${w.patient.lastName}`}
        description={`${w.patient.mrn} · DOB ${birthDate(w.patient.dateOfBirth)} · ${w.remake ? "Linked remake quote" : w.original ? "Revise quote" : "New quote"}`}
        action={
          <Link className="button secondary" href={`/optical?patient=${w.patient.id}`}>
            Patient optical orders
          </Link>
        }
      />
      <OpticalQuoteEditor w={w} initialPrescription={q.prescription} />
    </div>
  );
}
