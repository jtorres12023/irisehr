import Link from "next/link";
import { notFound } from "next/navigation";
import { context, can, audit } from "@/lib/auth";
import { inPractice } from "@/lib/db";
import { handoffRecordTx } from "@/lib/prescriptions/release";
import { PageHeading, NoAccess, Badge } from "@/components/ui";
import { PrintButton } from "@/components/forms";
import { PrescriptionSheet } from "@/components/prescription-sheet";
import { PrescriptionReleaseForm } from "@/components/prescription-release";
export default async function Handoff({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await context();
  if (!can(ctx, "patients")) return <NoAccess />;
  const { id } = await params;
  const rx = await inPractice(
    ctx.practiceId,
    async (tx) => {
      const row = await handoffRecordTx(tx, ctx, id);
      if (row) await audit(tx, ctx, "PRESCRIPTION_HANDOFF_VIEWED", "Prescription", id);
      return row;
    },
    { isolationLevel: "RepeatableRead" },
  );
  if (!rx) notFound();
  return (
    <>
      <PageHeading
        eyebrow="FINAL PRESCRIPTION HANDOFF"
        title="Review paper delivery"
        description="Confirm the patient and issued prescription before recording delivery. Printing alone does not record release."
        action={
          <div className="button-group no-print">
            <Link className="button secondary" href="/prescriptions/releases">
              Release queue
            </Link>
            {can(ctx, "readChart") && (
              <Link className="button secondary" href={`/prescriptions/${id}`}>
                Clinical prescription record
              </Link>
            )}
            {can(ctx, "billing") && rx.state === "CURRENT" && (
              <Link
                className="button secondary"
                href={`/optical/new?patient=${rx.patientId}&prescription=${id}`}
              >
                New optical quote
              </Link>
            )}
            <PrintButton />
          </div>
        }
      />
      <div className="patient-grid prescription-workspace">
        <PrescriptionSheet
          timezone={ctx.timezone}
          rx={{
            ...rx,
            release: rx.release
              ? { outcome: rx.release.outcome, releasedAt: rx.release.releasedAt.toISOString() }
              : null,
          }}
          outgoing={
            ["SUPERSEDED", "VOIDED"].includes(rx.state)
              ? { replacementId: rx.replacementId }
              : undefined
          }
          handoff
        />
        <aside className="card padded stack no-print">
          {rx.release ? (
            <>
              <h2>Recorded delivery</h2>
              <Badge status="RELEASED" />
              <dl className="details-grid single">
                <div>
                  <dt>Outcome</dt>
                  <dd>{rx.release.outcome.toLowerCase()}</dd>
                </div>
                <div>
                  <dt>Recorded</dt>
                  <dd>{rx.release.releasedAt.toISOString()}</dd>
                </div>
                <div>
                  <dt>Recorded by</dt>
                  <dd>{rx.witnessName}</dd>
                </div>
                <div>
                  <dt>Evidence / details</dt>
                  <dd className="preserve">{rx.release.acknowledgment}</dd>
                </div>
              </dl>
              <p>
                Original delivery evidence stays attached to this prescription after expiration or
                correction.
              </p>
            </>
          ) : rx.state !== "CURRENT" ? (
            <>
              <h2>Historical prescription</h2>
              <p>Release is unavailable for {rx.state.toLowerCase()} prescriptions.</p>
              {rx.replacementId && (
                <Link href={`/prescriptions/${rx.replacementId}/release`}>
                  Review replacement for delivery
                </Link>
              )}
            </>
          ) : (
            <>
              <h2>Record paper release</h2>
              <p>
                Give the final paper prescription to the patient before requesting acknowledgment.
                Retain the acknowledgment reference or record refusal.
              </p>
              <PrescriptionReleaseForm id={id} basisFingerprint={rx.releaseBasis} />
            </>
          )}
        </aside>
      </div>
    </>
  );
}
