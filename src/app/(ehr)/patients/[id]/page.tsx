import { clinicalVisitLabel, importedClinical } from "@/lib/demo/clinical-date";
import { MeasurementTrends } from "@/components/measurement-trends";
import { longitudinalWorkspace } from "@/lib/longitudinal/service";
import { MedicationsCare } from "@/components/medications-care";
import { problemWorkspace } from "@/lib/problems/service";
import { PatientProblems } from "@/components/patient-problems";
import { eyeLabels } from "@/lib/problems/contract";
import { PatientDetailsEditor } from "@/components/patient-details-editor";
import { detailsFromPatient } from "@/lib/patient-details";
import { PatientActivity } from "@/components/patient-activity";
import { recordStamp } from "@/lib/format";
import { PatientHistoryEditor } from "@/components/patient-history-editor";
import { readPatientHistory } from "@/lib/patient-history";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FileText, CalendarDays, AlertCircle, Download } from "lucide-react";
import { context, can, audit } from "@/lib/auth";
import { inPractice } from "@/lib/db";
import { patientChart } from "@/lib/queries";
import { age, birthDate, date } from "@/lib/format";
import { templates } from "@/lib/clinical";
import { PageHeading, Badge, Empty } from "@/components/ui";
import { ActionForm, Field } from "@/components/forms";
import { encounterAction } from "@/app/actions";
import { ChartTabs } from "@/components/chart-tabs";
import type { Findings } from "@/lib/clinical";
import { UploadForm } from "@/components/upload-form";

export default async function PatientPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params,
    ctx = await context();
  if (!can(ctx, "readChart")) {
    const patient = await inPractice(ctx.practiceId, async (tx) => {
      const p = await tx.patient.findFirst({
        where: { id, practiceId: ctx.practiceId },
        select: {
          id: true,
          demographicsVersion: true,
          demographicsRevisions: { orderBy: { version: "desc" }, take: 20 },
          firstName: true,
          lastName: true,
          mrn: true,
          dateOfBirth: true,
          phone: true,
          email: true,
          guardian: true,
          insurance: true,
        },
      });
      if (p) await audit(tx, ctx, "DEMOGRAPHICS_VIEWED", "Patient", id);
      return p;
    });
    if (!patient) notFound();
    return (
      <>
        <PageHeading
          eyebrow={patient.mrn}
          title={`${patient.firstName} ${patient.lastName}`}
          description={`${birthDate(patient.dateOfBirth)} · ${age(patient.dateOfBirth)} years`}
          action={
            <Link href={`/schedule?patient=${id}#new`} className="button primary">
              Schedule visit
            </Link>
          }
        />
        <section className="card padded insurance-patient-link">
          <h2>Insurance & benefits</h2>
          <p>
            Medical and vision coverage, verification records, authorizations, and insurance
            documents.
          </p>
          <Link href={`/patients/${id}/insurance`} className="button secondary">
            Manage insurance
          </Link>
        </section>
        {can(ctx, "billing") && (
          <section className="card padded insurance-patient-link">
            <h2>Billing account</h2>
            <p>
              Review invoices, confirmed patient balances, insurance-pending charges, payments, and
              account credit.
            </p>
            <Link href={`/patients/${id}/billing`} className="button secondary">
              Manage billing
            </Link>
          </section>
        )}
        <Link href={`/work?scope=TEAM&patient=${id}`} className="button secondary">
          Patient work queue
        </Link>
        <Link className="button secondary" href={`/patients/${id}/intake`}>
          Patient intake / contact requests
        </Link>
        <Link className="button secondary" href={`/patients/${id}/recalls`}>
          Recalls &amp; waitlist
        </Link>
        <PatientDetailsEditor
          patientId={id}
          version={patient.demographicsVersion}
          details={detailsFromPatient(patient)}
          revisions={patient.demographicsRevisions.map((r) => ({
            ...r,
            createdAt: r.createdAt.toISOString(),
          }))}
        />
      </>
    );
  }
  const patient = await patientChart(ctx, id);
  if (!patient) notFound();
  const problems = await problemWorkspace(ctx, id);
  const longitudinal = await longitudinalWorkspace(ctx, id);
  const activeProblems = problems.current.filter((p) => p.status === "ACTIVE");
  const drafts = patient.encounters.filter((e) => e.status === "DRAFT");
  const signed = patient.encounters.filter((e) => e.status === "SIGNED");
  const hasImportedHistory = patient.encounters.some(importedClinical);
  const currentDraft = drafts.find((e) => e.providerId === ctx.userId);
  const visitList = (encounters: typeof patient.encounters) => (
    <div className="chart-visit-list">
      {encounters.map((e) => (
        <Link href={`/encounters/${e.id}`} className="chart-visit" key={e.id}>
          <div className="chart-visit-date">
            {clinicalVisitLabel(e, ctx.timezone)}
            <span>
              {e.status === "DRAFT" ? "Open encounter" : e.signedBy || "Signed encounter"}
            </span>
          </div>
          <div className="chart-visit-description">
            <strong>{templates[e.template as keyof typeof templates] || e.template}</strong>
            <p>{(e.findings as Findings).complaint || "No chief complaint documented."}</p>
          </div>
          <div className="chart-visit-state">
            <Badge status={e.status} />
            <span>{e.status === "DRAFT" ? "Open exam" : "View record"}</span>
          </div>
        </Link>
      ))}
    </div>
  );
  return (
    <div className="clinical-workspace patient-workspace">
      <PageHeading
        eyebrow={`Patient chart · ${patient.mrn}`}
        title={`${patient.firstName} ${patient.lastName}`}
        description={`DOB ${birthDate(patient.dateOfBirth)} · ${age(patient.dateOfBirth)} years`}
        action={
          <div className="button-group no-print">
            <Link href={`/work?scope=TEAM&patient=${id}`} className="button secondary">
              Patient work queue
            </Link>
            <Link href={`/schedule?patient=${id}#new`} className="button secondary">
              <CalendarDays size={17} /> Schedule visit
            </Link>
            {currentDraft ? (
              <Link href={`/encounters/${currentDraft.id}`} className="button primary">
                Continue exam
              </Link>
            ) : (
              <a href="#new-exam" className="button primary">
                New exam
              </a>
            )}
          </div>
        }
      />
      {hasImportedHistory && (
        <p className="record-update-meta" role="note">
          Fictional clinical history imported for this demo. Visit dates are separate from actual
          import/signing times; no human clinical review is asserted.
        </p>
      )}
      <p className="record-update-meta">
        Latest recorded change:{" "}
        {patient.lastChange
          ? `${recordStamp(patient.lastChange.at)} · ${patient.lastChange.name}`
          : "not recorded"}
      </p>
      <div className="allergy-banner clinical-allergies" role="note">
        <AlertCircle size={18} aria-hidden="true" />
        <strong>Allergies</strong>
        <span>{patient.allergies || "Unknown — not reviewed"}</span>
      </div>
      <div className="chart-layout">
        <ChartTabs
          sections={[
            {
              id: "visits",
              label: "Visits",
              count: patient.encounters.length,
              content: (
                <div className="stack">
                  {!!drafts.length && (
                    <section className="card chart-open-visits" aria-labelledby="open-visits-title">
                      <div className="card-header">
                        <div>
                          <h2 id="open-visits-title">Open exams</h2>
                          <p>Continue an existing encounter.</p>
                        </div>
                        <span className="clinical-count">{drafts.length}</span>
                      </div>
                      {visitList(drafts)}
                    </section>
                  )}
                  <section className="card" aria-labelledby="visit-history-title">
                    <div className="card-header">
                      <div>
                        <h2 id="visit-history-title">Signed encounter history</h2>
                        <p>Most recent first.</p>
                      </div>
                    </div>
                    {signed.length ? (
                      visitList(signed)
                    ) : (
                      <Empty
                        title="No signed encounters"
                        description="Signed exams will appear here. Start an encounter to document an exam."
                      />
                    )}
                  </section>
                </div>
              ),
            },
            {
              id: "problems",
              label: "Problems",
              count: activeProblems.length,
              content: <PatientProblems w={problems} />,
            },
            {
              id: "medications-care",
              label: "Medications & care",
              content: <MedicationsCare w={longitudinal} />,
            },
            {
              id: "orders-results",
              label: "Orders & results",
              content: (
                <section className="card padded">
                  <h2>Orders & results</h2>
                  <p>
                    Place patient or exam-linked test orders, record manual results and attach clean
                    clinical documents. Result receipt remains separate from clinician review.
                  </p>
                  <Link className="button primary" href={`/patients/${id}/orders`}>
                    Open test orders
                  </Link>
                  <Link className="button secondary" href={`/patients/${id}/intake`}>
                    Patient intake reconciliation
                  </Link>
                  <Link className="button secondary" href={`/patients/${id}/recalls`}>
                    Recalls &amp; waitlist
                  </Link>
                  <Link className="button secondary" href={`/patients/${id}/clinical-portal`}>
                    Portal documents &amp; consent
                  </Link>
                  <Link className="button secondary" href={`/patients/${id}/messages`}>
                    Clinical messages
                  </Link>
                  <Link className="button secondary" href={`/patients/${id}/referrals`}>
                    Referrals & outside records
                  </Link>
                </section>
              ),
            },
            {
              id: "measurements",
              label: "Measurements",
              lazy: true,
              content: <MeasurementTrends patientId={id} />,
            },
            {
              id: "prescriptions",
              label: "Prescriptions",
              count: patient.prescriptions.length,
              content: (
                <section className="card">
                  <div className="card-header">
                    <div>
                      <h2>Prescriptions</h2>
                      <p>Final prescriptions and release records.</p>
                      {can(ctx, "billing") && (
                        <Link className="text-link" href={`/optical?patient=${id}`}>
                          Optical quotes and orders
                        </Link>
                      )}
                      <Link className="text-link" href={`/patients/${id}/contact-lenses`}>
                        Contact lens trial fittings
                      </Link>
                    </div>
                    {can(ctx, "sign") && (
                      <Link className="text-link" href={`/prescriptions/new?patient=${id}`}>
                        New prescription
                      </Link>
                    )}
                  </div>
                  {patient.prescriptions.length ? (
                    <div className="encounter-list">
                      {patient.prescriptions.map((rx) => (
                        <Link
                          href={`/prescriptions/${rx.id}`}
                          key={rx.id}
                          className="encounter-item"
                        >
                          <div>
                            <strong>
                              {rx.kind === "SPECTACLE" ? "Spectacle" : "Contact lens"} prescription
                            </strong>
                            <small>
                              {date(rx.issuedAt)} · Expires {birthDate(rx.expiresAt)}
                            </small>
                          </div>
                          <div className="button-group">
                            <Badge status={rx.state} />
                            <Badge status={rx.release ? "RELEASED" : "RELEASE_PENDING"} />
                          </div>
                        </Link>
                      ))}
                    </div>
                  ) : (
                    <div className="compact-empty">No final prescriptions issued.</div>
                  )}
                </section>
              ),
            },
            {
              id: "documents",
              label: "Documents",
              count: patient.documents.length,
              content: (
                <section className="card padded chart-documents">
                  <h2>Documents</h2>
                  <p className="muted-text">
                    PDF, JPEG, or PNG · 10 MB maximum. Quarantined files are unavailable until
                    scanned.
                  </p>
                  <UploadForm patientId={id} />
                  {patient.documents.length ? (
                    patient.documents.map((d) => (
                      <div key={d.id} className="document-row">
                        <FileText size={18} aria-hidden="true" />
                        <span>
                          <strong>{d.name}</strong>
                          <small>
                            {Math.ceil(d.size / 1024)} KB · {date(d.createdAt)}
                          </small>
                        </span>
                        <Badge status={d.status} />
                        {d.status === "CLEAN" && (
                          <a className="text-link" href={`/api/documents/${d.id}`}>
                            Download
                          </a>
                        )}
                      </div>
                    ))
                  ) : (
                    <p className="compact-empty">No documents attached.</p>
                  )}
                </section>
              ),
            },
            {
              id: "insurance",
              label: "Insurance",
              content: (
                <section className="card padded">
                  <h2>Insurance & benefits</h2>
                  <p>
                    Review medical and vision coverage, service-date verification, authorizations,
                    and supporting documents.
                  </p>
                  <Link href={`/patients/${id}/insurance`} className="button secondary">
                    Manage insurance
                  </Link>
                </section>
              ),
            },
            ...(can(ctx, "billing")
              ? [
                  {
                    id: "billing",
                    label: "Billing",
                    content: (
                      <section className="card padded">
                        <h2>Billing account</h2>
                        <p>
                          Review invoices, payments, and patient balances separately from
                          insurance-pending charges.
                        </p>
                        <Link href={`/patients/${id}/billing`} className="button secondary">
                          Manage billing
                        </Link>
                      </section>
                    ),
                  },
                ]
              : []),
            {
              id: "history",
              label: "History & details",
              content: (
                <div className="stack">
                  <PatientHistoryEditor
                    patientId={id}
                    version={patient.historyVersion}
                    history={readPatientHistory(patient)}
                    updates={patient.historyUpdates}
                    revisions={patient.historyRevisions.map((r) => ({
                      ...r,
                      createdAt: r.createdAt.toISOString(),
                    }))}
                  />
                  <PatientDetailsEditor
                    patientId={id}
                    version={patient.demographicsVersion}
                    details={detailsFromPatient(patient)}
                    revisions={patient.demographicsRevisions.map((r) => ({
                      ...r,
                      createdAt: r.createdAt.toISOString(),
                    }))}
                  />
                  <a href={`/patients/${id}/export`} className="button secondary">
                    <Download size={16} /> Export record
                  </a>
                </div>
              ),
            },
            {
              id: "activity",
              label: "Activity",
              lazy: true,
              content: <PatientActivity patientId={id} />,
            },
          ]}
        />
        <aside className="chart-context stack" aria-label="Patient context">
          <section className="card padded" id="new-exam">
            <h2>Start a new exam</h2>
            {!!drafts.length && (
              <p className="muted-text">
                {drafts.length} open {drafts.length === 1 ? "exam" : "exams"} on this chart. Review
                before starting another.
              </p>
            )}
            <ActionForm action={encounterAction} label="Start encounter" className="stack">
              <input type="hidden" name="patientId" value={id} />
              <Field label="Exam type">
                <select name="template">
                  {Object.entries(templates).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </Field>
            </ActionForm>
          </section>
          <section className="chart-summary" aria-labelledby="patient-summary-title">
            <h2 id="patient-summary-title">Clinical summary</h2>
            <h3>Active problems · {activeProblems.length}</h3>
            <p className="muted-text">
              {problems.reviewCurrent ? "List reviewed" : "Problem list needs review"}
            </p>
            {activeProblems.length ? (
              <ul>
                {activeProblems.slice(0, 5).map((p) => (
                  <li key={p.id}>
                    {p.label} · {eyeLabels[p.eye as keyof typeof eyeLabels]} ·{" "}
                    {p.verification.toLowerCase()}
                    {p.sourceEncounterId && (
                      <>
                        {" "}
                        · <Link href={`/encounters/${p.sourceEncounterId}`}>source</Link>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p>
                {problems.reviewCurrent && problems.review?.state === "NO_ACTIVE_PROBLEMS"
                  ? "Reviewed: no active problems."
                  : "No active entries documented; review status remains explicit."}
              </p>
            )}
            {activeProblems.length > 5 && <p>{activeProblems.length - 5} more in Problems.</p>}
            {signed[0] && (
              <p>
                Last signed visit:{" "}
                <Link href={`/encounters/${signed[0].id}`}>
                  {clinicalVisitLabel(signed[0], ctx.timezone)}
                </Link>{" "}
                · {signed[0].signedBy}
              </p>
            )}
            {longitudinal.plans.some((p) => p.payload.status === "ACTIVE") && (
              <>
                <h3>Active care plans</h3>
                <ul>
                  {longitudinal.plans
                    .filter((p) => p.payload.status === "ACTIVE")
                    .slice(0, 3)
                    .map((p) => (
                      <li key={p.id}>
                        {p.payload.kind === "CARE_PLAN"
                          ? `${p.payload.title} · follow-up ${p.payload.followUpOn || "not specified"}`
                          : ""}
                        {p.workTaskId && (
                          <>
                            {" "}
                            · <Link href={`/work/${p.workTaskId}`}>work</Link>
                          </>
                        )}
                      </li>
                    ))}
                </ul>
              </>
            )}
            <p className="muted-text">Current patient history</p>
            <dl>
              {Object.entries({
                "Medication evidence": longitudinal.reconciliationCurrent
                  ? longitudinal.reconciliation?.state.toLowerCase().replaceAll("_", " ")
                  : "Not reconciled or changed since review",
                "Current structured medications":
                  longitudinal.medications
                    .filter((r) => ["ACTIVE", "ON_HOLD"].includes(r.payload.status))
                    .map((r) => (r.payload.kind === "MEDICATION" ? r.payload.name : ""))
                    .slice(0, 5)
                    .join(", ") || "No structured entries; review remains explicit",
                "Ocular history": patient.ocularHistory,
                "Medical history": patient.medicalHistory,
              }).map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value || "Not documented"}</dd>
                </div>
              ))}
            </dl>
          </section>
        </aside>
      </div>
    </div>
  );
}
