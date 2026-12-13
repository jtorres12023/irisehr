"use client";
import { clinicalVisitLabel } from "@/lib/demo/clinical-date";
import Link from "next/link";
import type { clinicalWorkspace, publicationPreview } from "@/lib/clinical-portal/service";
import type { ClinicalSnapshot } from "@/lib/clinical-portal/contract";
import { ClinicalPortalForm } from "./clinical-portal-form";
import { ClinicalDocumentCopy } from "./clinical-document-copy";
import { Badge } from "./ui";
type W = Awaited<ReturnType<typeof clinicalWorkspace>>;
export function ClinicalPortalStaff({
  w,
  preview,
  canPublish,
}: {
  w: W;
  preview: Awaited<ReturnType<typeof publicationPreview>> | null;
  canPublish: boolean;
}) {
  const base = `/patients/${w.patient.id}/clinical-portal`;
  return (
    <div className="stack">
      <nav className="button-group">
        <Link href={`/patients/${w.patient.id}`} className="button secondary">
          Back to chart
        </Link>
        <a href="#publications" className="button secondary">
          Published copies
        </a>
        <a href="#consents" className="button secondary">
          Consent responses
        </a>
        <Link className="button secondary" href="/clinical-consents">
          Consent review queue
        </Link>
      </nav>
      <div className="notice">
        Only explicitly approved copies appear in the adult patient portal. Publishing does not
        record paper prescription handoff or accept a consent. Withdrawal blocks future portal
        access; downloaded copies cannot be recalled.
      </div>
      <section className="card padded stack">
        <h2>Release a clinical document</h2>
        <p>
          Choose a signed visit for a curated summary, or a current issued prescription. Review the
          exact patient-facing fields before publication.
        </p>
        <div className="form-grid">
          <div>
            <h3>Signed visits</h3>
            {w.visits.length === 0 && <p>No signed visits.</p>}
            {w.visits.map((v) => (
              <p key={v.id}>
                <Link href={`${base}?kind=VISIT_SUMMARY&source=${v.id}`}>
                  {clinicalVisitLabel(v)} · {v.signedBy}
                </Link>{" "}
                · <Link href={`/encounters/${v.id}`}>Open exam</Link>
              </p>
            ))}
          </div>
          <div>
            <h3>Issued prescriptions</h3>
            {w.prescriptions.length === 0 && <p>No issued prescriptions.</p>}
            {w.prescriptions.map((r) => (
              <p key={r.id}>
                <Link href={`${base}?kind=PRESCRIPTION&source=${r.id}`}>
                  {r.kind} · {r.issuedAt.toISOString().slice(0, 10)}
                </Link>
                <span className="muted"> · Validity checked on selection</span>
              </p>
            ))}
          </div>
        </div>
      </section>
      {preview && (
        <section className="card padded stack">
          <h2>
            {preview.snapshot.kind === "VISIT_SUMMARY"
              ? "Prepare patient summary"
              : "Review issued prescription copy"}
          </h2>
          {preview.snapshot.kind === "VISIT_SUMMARY" && (
            <p>
              Read the signed exam and any addenda before writing the approved summary. Chart text
              is never copied automatically.
            </p>
          )}
          {preview.addenda.length > 0 && (
            <details className="card padded">
              <summary>Addenda to review ({preview.addenda.length})</summary>
              {preview.addenda.map((a) => (
                <article key={a.id}>
                  <p>
                    {a.authorName} · {a.createdAt}
                  </p>
                  <p className="preserve-whitespace">{a.text}</p>
                </article>
              ))}
            </details>
          )}
          {canPublish ? (
            <ClinicalPortalForm
              key={`${preview.sourceId}:${preview.basisFingerprint}`}
              mode="PUBLISH"
              payload={(fd) => ({
                patientId: w.patient.id,
                sourceId: preview.sourceId,
                kind: preview.snapshot.kind,
                basisFingerprint: preview.basisFingerprint,
                title: String(fd.get("title") ?? "Issued prescription"),
                summary: String(fd.get("summary") ?? ""),
                plan: String(fd.get("plan") ?? ""),
                followUp: String(fd.get("followUp") ?? ""),
                reason: String(fd.get("reason") ?? ""),
              })}
              preview={(d) => (
                <ClinicalDocumentCopy
                  s={
                    preview.snapshot.kind === "VISIT_SUMMARY"
                      ? {
                          ...preview.snapshot,
                          content: {
                            title: String(d.title),
                            summary: String(d.summary),
                            plan: String(d.plan),
                            followUp: String(d.followUp),
                          },
                        }
                      : preview.snapshot
                  }
                />
              )}
              confirmation="I reviewed the signed source, addenda and exact patient-facing copy, and approve publication."
              submit="Publish patient copy"
            >
              {preview.snapshot.kind === "VISIT_SUMMARY" ? (
                <>
                  <label>
                    Title
                    <input
                      name="title"
                      required
                      minLength={3}
                      maxLength={160}
                      defaultValue="Visit summary"
                    />
                  </label>
                  <label>
                    Patient-facing summary
                    <textarea name="summary" required minLength={3} maxLength={10000} rows={5} />
                  </label>
                  <label>
                    Plan
                    <textarea name="plan" maxLength={10000} rows={3} />
                  </label>
                  <label>
                    Follow-up instructions
                    <textarea name="followUp" maxLength={5000} rows={3} />
                  </label>
                </>
              ) : (
                <ClinicalDocumentCopy s={preview.snapshot} />
              )}
              <label>
                Private publication reason
                <textarea name="reason" required minLength={3} maxLength={2000} rows={2} />
              </label>
            </ClinicalPortalForm>
          ) : (
            <p>Optometrist approval is required to publish.</p>
          )}
        </section>
      )}
      <section className="card padded stack" id="publications">
        <h2>
          Published copies <span className="muted">({w.publications.length})</span>
        </h2>
        {w.publications.length === 0 && <p>No clinical documents have been published.</p>}
        {[...w.publications].reverse().map((p) => (
          <article className="card padded stack" key={p.id}>
            <div>
              <Badge status={p.status} />
              <p>
                {p.kind.replaceAll("_", " ")} · {p.createdAt.toISOString()} · {p.actorName}
              </p>
            </div>
            <details>
              <summary>Approved copy and release history</summary>
              <ClinicalDocumentCopy s={p.snapshot as unknown as ClinicalSnapshot} />
              <p className="muted">Original hash: {p.sha256}</p>
              {p.events.map((e) => (
                <p key={e.id}>
                  {e.kind} · {e.actorName} · {e.createdAt.toISOString()}
                  <br />
                  {e.reason}
                </p>
              ))}
            </details>
            {p.status === "SOURCE_CHANGED" && (
              <p className="notice">
                Source validity or patient details changed. Future downloads are blocked. Withdraw
                this copy before publishing a newly reviewed replacement.
              </p>
            )}
            {canPublish && p.status !== "WITHDRAWN" && (
              <ClinicalPortalForm
                mode="WITHDRAW"
                payload={(fd) => ({
                  patientId: w.patient.id,
                  publicationId: p.id,
                  basisFingerprint: p.basisFingerprint,
                  reason: String(fd.get("reason") ?? ""),
                })}
                confirmation="I reviewed this publication and intend to stop future portal access."
                submit="Withdraw patient copy"
              >
                <label>
                  Private withdrawal reason
                  <input name="reason" required minLength={3} maxLength={2000} />
                </label>
              </ClinicalPortalForm>
            )}
          </article>
        ))}
      </section>
      <section className="card padded stack" id="consents">
        <h2>Patient consent responses</h2>
        <p>
          These are patient decisions on exact form versions. Staff review records acknowledgment or
          follow-up without changing the patient's decision.
        </p>
        {w.responses.length === 0 && <p>No responses received.</p>}
        {[...w.responses].reverse().map((r) => (
          <article key={r.id} className="card padded stack">
            <h3>{(r.formSnapshot as { title: string }).title}</h3>
            <p>
              Form version {(r.formSnapshot as { version: number }).version} · Response {r.version}{" "}
              · {r.patientName} · {r.createdAt.toISOString()}
            </p>
            <p>
              <Badge status={r.decision} /> <Badge status={r.status} />
            </p>
            <details>
              <summary>Exact form and review history</summary>
              <p className="preserve-whitespace">{(r.formSnapshot as { body: string }).body}</p>
              {r.reviews.map((v) => (
                <p key={v.id}>
                  {v.decision} · {v.actorName} · {v.createdAt.toISOString()}
                  <br />
                  {v.note}
                </p>
              ))}
            </details>
            {r.status !== "SUPERSEDED" && (
              <ClinicalPortalForm
                key={`${r.id}:${r.reviewVersion}`}
                mode="REVIEW"
                payload={(fd) => ({
                  patientId: w.patient.id,
                  responseId: r.id,
                  version: r.reviewVersion,
                  basisFingerprint: r.basisFingerprint,
                  decision: String(fd.get("decision")),
                  reason: String(fd.get("reason")),
                })}
                confirmation="I reviewed the exact form version, patient response and review history."
                submit="Record staff review"
              >
                <label>
                  Review disposition
                  <select aria-label="Review disposition" name="decision">
                    <option value="REVIEWED">Reviewed</option>
                    <option value="FOLLOW_UP">Follow-up needed</option>
                  </select>
                </label>
                <label>
                  Private review note
                  <textarea name="reason" required minLength={3} maxLength={2000} />
                </label>
              </ClinicalPortalForm>
            )}
          </article>
        ))}
      </section>
    </div>
  );
}
