import Link from "next/link";
import { notFound } from "next/navigation";
import { context, can } from "@/lib/auth";
import { inPractice } from "@/lib/db";
import { fittingWorkspace } from "@/lib/contact-lenses/service";
import { ContactLensFittings } from "@/components/contact-lens-fittings";
import { PageHeading, NoAccess } from "@/components/ui";
import { PrintButton } from "@/components/forms";
export default async function ContactLenses({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ episode?: string; encounter?: string }>;
}) {
  const ctx = await context();
  if (!can(ctx, "readChart")) return <NoAccess />;
  const { id } = await params,
    query = await searchParams;
  const patient = await inPractice(ctx.practiceId, (tx) =>
    tx.patient.findFirst({
      where: { id, practiceId: ctx.practiceId },
      select: { firstName: true, lastName: true, mrn: true },
    }),
  );
  if (!patient) notFound();
  let w;
  try {
    w = await fittingWorkspace(ctx, id, query.encounter);
  } catch (e) {
    if (e instanceof Error && e.message === "Linked visit not found.") notFound();
    throw e;
  }
  return (
    <div className="clinical-workspace fitting-workspace stack">
      <PageHeading
        eyebrow="CONTACT LENS TRIAL FITTINGS"
        title={`${patient.firstName} ${patient.lastName}`}
        description={patient.mrn}
        action={
          <div className="button-group no-print">
            <Link href={`/patients/${id}`} className="button secondary">
              Patient chart
            </Link>
            <PrintButton />
          </div>
        }
      />
      <ContactLensFittings
        w={w}
        initialEpisode={query.episode}
        initialEncounter={query.encounter}
      />
    </div>
  );
}
