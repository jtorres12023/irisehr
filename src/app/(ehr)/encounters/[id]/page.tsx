import { clinicalVisitLabel, importedClinical } from "@/lib/demo/clinical-date";
import { listExamQuickPhrases, listStartingPoints } from "@/lib/services";
import { readPatientHistory, summarizeHistory } from "@/lib/patient-history";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertCircle } from "lucide-react";
import { context, can } from "@/lib/auth";
import { encounterChart } from "@/lib/queries";
import { age, birthDate, date } from "@/lib/format";
import { templates, type Findings } from "@/lib/clinical";
import { PageHeading, NoAccess, Badge } from "@/components/ui";
import { EncounterEditor } from "@/components/encounter-editor";
import { SignedChart, type SignedSnapshot } from "@/components/signed-chart";
import { ActionForm, Field } from "@/components/forms";
import { addendumAction } from "@/app/actions";
import { RefractionRecords } from "@/components/refraction-records";
import { refractionViews } from "@/lib/instruments/contract";
export default async function EncounterPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params,
    ctx = await context();
  if (!can(ctx, "readChart")) return <NoAccess />;
  const data = await encounterChart(ctx, id);
  if (!data) notFound();
  const { encounter: e, previous, lastChange } = data,
    p = e.patient;
  return (
    <div className="clinical-workspace exam-workspace">
      {importedClinical(e) && (
        <p className="record-update-meta" role="note">
          Fictional imported visit · {clinicalVisitLabel(e, ctx.timezone)}. Automatically generated
          demo evidence; signing/import timestamps record the actual load, not a historical human
          signature.
        </p>
      )}
      <PageHeading
        eyebrow={`${templates[e.template as keyof typeof templates]} · ${clinicalVisitLabel(e, ctx.timezone)}`}
        title={`${p.firstName} ${p.lastName}`}
        description={`${p.mrn} · ${birthDate(p.dateOfBirth)} · ${age(p.dateOfBirth)} years`}
        action={
          <div className="button-group no-print">
            <Badge status={e.status} />
            <Link className="button secondary" href={`/encounters/${id}/closure`}>
              Visit checkout
            </Link>
            <Link href={`/encounters/${id}/readiness`} className="button secondary">
              Visit readiness
            </Link>
            <Link
              href={`/work?scope=TEAM&patient=${p.id}&encounter=${id}#new-task`}
              className="button secondary"
            >
              Follow-up tasks
            </Link>
            <Link href={`/patients/${p.id}`} className="button secondary">
              Patient chart
            </Link>
            <Link href={`/encounters/${id}/refractions`} className="button secondary">
              Refractions
            </Link>
            <Link
              href={`/patients/${p.id}/contact-lenses?encounter=${id}`}
              className="button secondary"
            >
              Contact lens fittings
            </Link>
            <Link href={`/patients/${p.id}/orders?encounter=${id}`} className="button secondary">
              Test orders & results
            </Link>
            <Link href={`/patients/${p.id}/referrals?encounter=${id}`} className="button secondary">
              New referral
            </Link>
            {e.status === "SIGNED" && (
              <Link href={`/encounters/${id}/print`} className="button secondary">
                Print signed chart
              </Link>
            )}
            {can(ctx, "sign") && (
              <Link
                href={`/prescriptions/new?patient=${p.id}&encounter=${id}`}
                className="button secondary"
              >
                New prescription
              </Link>
            )}
          </div>
        }
      />
      <div className="allergy-banner clinical-allergies" role="note">
        <AlertCircle size={18} />
        <strong>{e.status === "SIGNED" ? "Current allergies" : "Allergies"}</strong>
        <span>{p.allergies || "Unknown — not reviewed"}</span>
      </div>
      {e.status === "DRAFT" ? (
        <EncounterEditor
          objectiveRecords={refractionViews(e.refractions)}
          initialStartingPoints={await listStartingPoints(ctx, id)}
          initialQuickPhrases={await listExamQuickPhrases(ctx)}
          lastUpdate={
            lastChange
              ? { at: lastChange.createdAt.toISOString(), name: lastChange.actorName }
              : null
          }
          patientIdentity={`${p.firstName} ${p.lastName} · ${p.mrn}`}
          patientHistory={{
            medications: p.medications,
            medicalHistory: p.medicalHistory,
            ocularHistory: p.ocularHistory,
            familyHistory: summarizeHistory(
              "familyHistory",
              readPatientHistory(p).sections.familyHistory,
            ),
            eyeEvents: summarizeHistory("eyeEvents", readPatientHistory(p).sections.eyeEvents),
          }}
          refractionRecords={
            e.refractions.length ? (
              <RefractionRecords records={refractionViews(e.refractions)} />
            ) : undefined
          }
          id={e.id}
          initialVersion={e.version}
          initial={{
            findings: e.findings as Findings,
            diagnosis: e.diagnosis,
            procedureCodes: e.procedureCodes,
          }}
          template={e.template}
          canSign={can(ctx, "sign") && e.providerId === ctx.userId}
          previous={previous?.findings as Findings | null}
          previousDate={previous ? clinicalVisitLabel(previous, ctx.timezone) : undefined}
        />
      ) : (
        <div className="stack">
          <SignedChart snapshot={e.signedSnapshot as unknown as SignedSnapshot} />
          {e.addenda.map((a) => (
            <section className="card padded" key={a.id}>
              <h3>Addendum · {a.authorName}</h3>
              <small>
                {date(a.createdAt)} · {a.createdAt.toISOString()}
              </small>
              <p className="preserve">{a.text}</p>
            </section>
          ))}
          {can(ctx, "sign") && (
            <section className="card padded no-print">
              <h2>Add an attributed correction</h2>
              <p>The original signed chart remains unchanged.</p>
              <ActionForm action={addendumAction} label="Sign addendum" className="stack">
                <input type="hidden" name="id" value={id} />
                <Field label="Addendum">
                  <textarea name="text" required minLength={10} rows={4} />
                </Field>
                <label className="check">
                  <input type="checkbox" required /> I reviewed this correction and understand it
                  becomes a permanent part of the record.
                </label>
              </ActionForm>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
