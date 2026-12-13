import { inPractice } from "@/lib/db";
import { birthDate } from "@/lib/format";
import Link from "next/link";
import { notFound } from "next/navigation";
import { context, can } from "@/lib/auth";
import { fittingWorkspace } from "@/lib/contact-lenses/service";
import { FittingFinalizationForm } from "@/components/fitting-finalization";
import { NoAccess, PageHeading } from "@/components/ui";
export default async function Finalize({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ episode?: string }>;
}) {
  const ctx = await context();
  if (!can(ctx, "sign")) return <NoAccess />;
  const { id } = await params,
    { episode: episodeId } = await searchParams;
  let w;
  try {
    w = await fittingWorkspace(ctx, id);
  } catch (e) {
    if (e instanceof Error && e.message === "Patient not found.") notFound();
    throw e;
  }
  const patient = await inPractice(ctx.practiceId, (tx) =>
    tx.patient.findFirst({
      where: { id, practiceId: ctx.practiceId },
      select: { firstName: true, lastName: true, mrn: true, dateOfBirth: true },
    }),
  );
  if (!patient) notFound();
  const episode = w.episodes.find((e) => e.id === episodeId);
  if (!episode) notFound();
  return (
    <div className="clinical-workspace fitting-workspace stack">
      <PageHeading
        eyebrow="CLINICIAN FINALIZATION"
        title={`Review ${episode.title}`}
        description={`${patient.firstName} ${patient.lastName} · ${patient.mrn} · DOB ${birthDate(patient.dateOfBirth)}. Select trial evidence and confirm final values; this does not record delivery.}`}
        action={
          <Link
            className="button secondary"
            href={`/patients/${id}/contact-lenses?episode=${episode.id}`}
          >
            Back to fitting
          </Link>
        }
      />
      {episode.finalization ? (
        <section className="card padded">
          <p>This fitting already has an issued final prescription.</p>
          <Link href={`/prescriptions/${episode.finalization.prescriptionId}`}>
            Open issued prescription and any correction history
          </Link>
        </section>
      ) : !["OPEN", "CLOSED"].includes(episode.state) ? (
        <p className="notice">Only an open or closed fitting can be reviewed for finalization.</p>
      ) : (
        <FittingFinalizationForm patientId={id} episode={episode} />
      )}
    </div>
  );
}
