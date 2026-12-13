import Link from "next/link";
import { notFound } from "next/navigation";
import { context, can, audit } from "@/lib/auth";
import { inPractice } from "@/lib/db";
import {
  type InstrumentEnvelope,
  type SourceSnapshot,
  summarizeRefraction,
  stageLabels,
} from "@/lib/instruments/contract";
import { PageHeading, Badge, NoAccess } from "@/components/ui";
import { ActionForm, Field } from "@/components/forms";
import { ImportReviewForm } from "@/components/instrument-forms";
import { rejectInstrumentAction } from "@/app/instrument-actions";
export default async function ImportDetail({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await context();
  if (!can(ctx, "readChart")) return <NoAccess />;
  const { id } = await params;
  const data = await inPractice(ctx.practiceId, async (tx) => {
    const batch = await tx.instrumentImport.findFirst({
      where: { id, practiceId: ctx.practiceId },
      include: { refraction: { select: { encounterId: true } } },
    });
    if (!batch) return null;
    const encounters =
      can(ctx, "sign") && batch.status === "PENDING"
        ? await tx.encounter.findMany({
            where: { practiceId: ctx.practiceId, providerId: ctx.userId, status: "DRAFT" },
            select: {
              id: true,
              patientId: true,
              version: true,
              createdAt: true,
              template: true,
              patient: {
                select: { firstName: true, lastName: true, mrn: true, dateOfBirth: true },
              },
            },
            orderBy: { createdAt: "desc" },
            take: 500,
          })
        : [];
    await audit(tx, ctx, "INSTRUMENT_IMPORT_VIEWED", "InstrumentImport", id);
    return { batch, encounters };
  });
  if (!data) notFound();
  const { batch } = data,
    source = batch.sourceSnapshot as SourceSnapshot,
    envelope = batch.normalized as InstrumentEnvelope | null;
  const patients = Array.from(
    new Map(
      data.encounters.map((e) => [
        e.patientId,
        {
          id: e.patientId,
          label: `${e.patient.lastName}, ${e.patient.firstName} · ${e.patient.mrn} · DOB ${e.patient.dateOfBirth.toISOString().slice(0, 10)}`,
        },
      ]),
    ).values(),
  );
  return (
    <>
      <PageHeading
        eyebrow="IMPORT REVIEW"
        title={envelope ? stageLabels[envelope.refraction.stage] : "Result needs format correction"}
        description={`${source.name} · received ${batch.receivedAt.toISOString()}`}
        action={
          <div className="button-group">
            <Badge status={batch.status} />
            <Link href="/imports" className="button secondary">
              Back to inbox
            </Link>
          </div>
        }
      />
      <div className="patient-grid">
        <div className="stack">
          <section className="card padded">
            <h2>Source patient and measurement context</h2>
            <dl className="details-grid">
              <div>
                <dt>Source patient ID</dt>
                <dd>{envelope?.patient?.sourceId || "Not supplied"}</dd>
              </div>
              <div>
                <dt>Source patient name</dt>
                <dd>{envelope?.patient?.name || "Not supplied"}</dd>
              </div>
              <div>
                <dt>Source birth date</dt>
                <dd>{envelope?.patient?.dateOfBirth || "Not supplied"}</dd>
              </div>
              <div>
                <dt>Source encounter reference</dt>
                <dd>{envelope?.encounterReference || "Not supplied"}</dd>
              </div>
              <div>
                <dt>Measurement time</dt>
                <dd>{envelope?.refraction.measuredAt || "Unknown — not inferred"}</dd>
              </div>
              <div>
                <dt>Source local time / zone</dt>
                <dd>
                  {envelope?.refraction.sourceLocalTime || "Not supplied"} /{" "}
                  {envelope?.refraction.sourceTimeZone || "Not supplied"}
                </dd>
              </div>
            </dl>
            {(batch.warnings as string[]).map((w) => (
              <div className="notice" key={w}>
                {w}
              </div>
            ))}
            {(batch.errors as string[]).map((e) => (
              <div className="notice error" key={e}>
                {e}
              </div>
            ))}
            {envelope && (
              <pre className="measurement-summary">{summarizeRefraction(envelope.refraction)}</pre>
            )}
          </section>
          <section className="card padded">
            <h2>Provenance</h2>
            <dl className="details-grid">
              <div>
                <dt>Manufacturer / model</dt>
                <dd>
                  {source.manufacturer || "Unspecified"} {source.model}
                </dd>
              </div>
              <div>
                <dt>Adapter / format</dt>
                <dd>
                  {batch.adapter} / {batch.format}
                </dd>
              </div>
              <div>
                <dt>Source message ID</dt>
                <dd className="mono wrap">{batch.sourceMessageId}</dd>
              </div>
              <div>
                <dt>Content digest</dt>
                <dd className="mono wrap">{batch.digest}</dd>
              </div>
            </dl>
            <details>
              <summary>View preserved original payload</summary>
              <pre className="raw-payload">{batch.rawPayload}</pre>
            </details>
            <a className="text-link" href={`/imports/${batch.id}/source`}>
              Download original text
            </a>
          </section>
          {batch.reviewedAt && (
            <section className="card padded">
              <h2>Review decision</h2>
              <p>
                {batch.status.toLowerCase()} by {batch.reviewerName} ·{" "}
                {batch.reviewedAt.toISOString()}
              </p>
              <p className="preserve">{batch.reviewNote || "No additional review note."}</p>
              {batch.refraction && (
                <Link
                  className="button secondary"
                  href={`/encounters/${batch.refraction.encounterId}/refractions`}
                >
                  View recorded refraction
                </Link>
              )}
            </section>
          )}
        </div>
        <aside className="stack align-start">
          {batch.status === "PENDING" && can(ctx, "sign") ? (
            <>
              <section className="card padded">
                <h2>Confirm and accept</h2>
                <p className="muted-text">
                  Acceptance adds a separate refraction record and advances the draft version.
                  Existing findings remain available for comparison.
                </p>
                <ImportReviewForm
                  importId={batch.id}
                  unknownTime={!envelope?.refraction.measuredAt}
                  encounters={data.encounters.map((e) => ({
                    id: e.id,
                    patientId: e.patientId,
                    version: e.version,
                    label: `${e.template.replaceAll("_", " ")} · ${e.createdAt.toISOString().slice(0, 10)}`,
                  }))}
                  patients={patients}
                />
              </section>
              <section className="card padded">
                <h2>Reject this result</h2>
                <ActionForm
                  action={rejectInstrumentAction}
                  label="Reject import"
                  variant="secondary"
                  className="stack"
                >
                  <input type="hidden" name="importId" value={batch.id} />
                  <Field label="Rejection reason">
                    <textarea name="note" minLength={3} required />
                  </Field>
                </ActionForm>
              </section>
            </>
          ) : (
            <div className="notice">
              {batch.status === "ERROR"
                ? "Correct the source file and submit it again. The original failed attempt is retained."
                : batch.status === "PENDING"
                  ? "An optometrist must review and accept this import."
                  : "This review is complete. Its decision and source payload are preserved."}
            </div>
          )}
        </aside>
      </div>
    </>
  );
}
