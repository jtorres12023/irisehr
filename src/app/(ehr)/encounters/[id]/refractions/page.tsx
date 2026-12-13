import Link from "next/link";
import { notFound } from "next/navigation";
import { context, can, audit } from "@/lib/auth";
import { inPractice } from "@/lib/db";
import { PageHeading, Badge, NoAccess } from "@/components/ui";
import { RefractionRecords } from "@/components/refraction-records";
import { ManualRefractionForm } from "@/components/instrument-forms";
import type { RefractionView } from "@/lib/instruments/contract";
export default async function Refractions({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await context();
  if (!can(ctx, "readChart")) return <NoAccess />;
  const { id } = await params;
  const encounter = await inPractice(ctx.practiceId, async (tx) => {
    const e = await tx.encounter.findFirst({
      where: { id, practiceId: ctx.practiceId },
      include: {
        patient: { select: { firstName: true, lastName: true, mrn: true } },
        refractions: { orderBy: { recordedAt: "asc" } },
      },
    });
    if (e) await audit(tx, ctx, "REFRACTIONS_VIEWED", "Encounter", id);
    return e;
  });
  if (!encounter) notFound();
  const records = JSON.parse(JSON.stringify(encounter.refractions)) as RefractionView[];
  return (
    <>
      <PageHeading
        eyebrow={`REFRACTION WORKSPACE · ${encounter.patient.mrn}`}
        title={`${encounter.patient.firstName} ${encounter.patient.lastName}`}
        description="Objective, subjective, and existing-glasses readings are kept as distinct measurement records."
        action={
          <div className="button-group">
            <Badge status={encounter.status} />
            <Link href={`/encounters/${id}`} className="button secondary">
              Return to encounter
            </Link>
            <Link href="/imports" className="button primary">
              Open import inbox
            </Link>
          </div>
        }
      />
      <div className="notice">
        Save chart edits before using this workspace. Recording or accepting a refraction advances
        the encounter version. Prescriptions are issued separately.
      </div>
      <section className="card padded stack">
        <h2>Reviewed refractions</h2>
        <RefractionRecords records={records} />
      </section>
      {encounter.status === "DRAFT" && can(ctx, "sign") && encounter.providerId === ctx.userId && (
        <section className="card padded stack">
          <div>
            <h2>Record a manual refraction</h2>
            <p className="muted-text">
              For manual instruments or reviewed readings without an electronic export. Each saved
              set is permanent; add a new set with explanatory notes to correct a reading.
            </p>
          </div>
          <ManualRefractionForm
            patientId={encounter.patientId}
            encounterId={id}
            version={encounter.version}
          />
        </section>
      )}
    </>
  );
}
