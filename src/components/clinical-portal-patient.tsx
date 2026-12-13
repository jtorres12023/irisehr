"use client";
import Link from "next/link";
import type {
  portalClinicalWorkspace,
  FormSnapshot,
  PortalResponse,
} from "@/lib/clinical-portal/service";
import { ClinicalPortalForm } from "./clinical-portal-form";
import { Badge } from "./ui";
type W = Awaited<ReturnType<typeof portalClinicalWorkspace>>;
// Server supplies canonical evidence; no private chart data or staff note is sent to this component.
export function ClinicalPortalPatient({ w, bases }: { w: W; bases: Record<string, string> }) {
  function response(form: FormSnapshot, prior: PortalResponse | undefined, withdraw = false) {
    return (
      <ClinicalPortalForm
        key={`${form.id}:${prior?.id ?? "new"}:${withdraw}`}
        mode="RESPOND"
        payload={(fd) => ({
          formVersionId: form.id,
          previousId: prior?.id ?? "",
          version: prior?.version ?? 0,
          basisFingerprint: bases[`${form.id}:${withdraw ? "withdraw" : "respond"}`],
          decision: withdraw ? "WITHDRAW" : String(fd.get("decision")),
        })}
        confirmation={
          withdraw
            ? "I am the adult patient and wish to withdraw my latest acceptance of this exact form version."
            : "I am the adult patient, have read this exact form version, and am recording my own decision."
        }
        submit={withdraw ? "Withdraw acceptance" : "Record my decision"}
      >
        {!withdraw && (
          <label>
            My decision
            <select aria-label="My decision" name="decision" required defaultValue="">
              <option value="" disabled>
                Choose a decision
              </option>
              <option value="ACCEPT">Accept</option>
              <option value="DECLINE">Decline</option>
            </select>
          </label>
        )}
      </ClinicalPortalForm>
    );
  }
  return (
    <div className="stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">Your clinical records</div>
          <h1>Documents & consent</h1>
          <p>Copies approved by your clinician and your decisions on practice forms.</p>
        </div>
        <Link href="/portal/messages" className="button secondary">
          Clinical messages
        </Link>
        <Link href="/portal" className="button secondary">
          Back to portal
        </Link>
      </div>
      <section className="card padded stack">
        <h2>Clinical documents</h2>
        {w.documents.length === 0 && (
          <p>No clinical documents have been released. Contact the practice if you need a copy.</p>
        )}
        {w.documents.map((d) => (
          <article key={d.id}>
            <h3>{d.title}</h3>
            <p>
              Released {d.createdAt.toISOString().slice(0, 10)} · {d.kind.replaceAll("_", " ")}
            </p>
            {d.available ? (
              <a
                className="button secondary"
                href={`/api/portal/clinical/${d.id}`}
                target="_blank"
                rel="noreferrer"
              >
                Download approved PDF
              </a>
            ) : (
              <p className="notice">
                This copy is unavailable pending practice review. Contact the practice for a current
                copy.
              </p>
            )}
          </article>
        ))}
      </section>
      <section className="card padded stack">
        <h2>Practice consent forms</h2>
        <p>
          Read the form and choose your own decision. A new form version does not carry forward an
          earlier acceptance. These forms do not send a message to your care team; contact the
          practice for urgent questions.
        </p>
        {w.forms.length === 0 && <p>No current forms require a response.</p>}
        {w.forms.map((f) => {
          const prior = w.responses.filter((r) => r.formId === f.formId).at(-1);
          return (
            <article className="card padded stack" key={f.id}>
              <h3>{f.title}</h3>
              <p>
                {f.purpose} · Version {f.version}
              </p>
              <div className="preserve-whitespace">{f.body}</div>
              {prior && (
                <p>
                  Latest decision: <Badge status={prior.decision} /> ·{" "}
                  {prior.formVersionId === f.id
                    ? "This form version"
                    : "Earlier version; review this version before responding"}
                </p>
              )}
              {response(f, prior)}
            </article>
          );
        })}
      </section>
      <section className="card padded stack">
        <h2>Your response history</h2>
        {w.responses.length === 0 && <p>No decisions recorded.</p>}
        {[...w.responses].reverse().map((r) => {
          const current = !w.responses.some((n) => n.formId === r.formId && n.version > r.version);
          return (
            <article key={r.id} className="card padded stack">
              <h3>
                {r.formSnapshot.title} · Version {r.formSnapshot.version}
              </h3>
              <p>
                <Badge status={r.decision} /> · {r.createdAt.toISOString()} ·{" "}
                {current ? "Latest response" : "Earlier response"}
              </p>
              <p>Practice review: {r.reviewStatus === "REVIEWED" ? "Reviewed" : "Pending"}</p>
              <details>
                <summary>View the exact form you responded to</summary>
                <p>{r.formSnapshot.purpose}</p>
                <p className="preserve-whitespace">{r.formSnapshot.body}</p>
              </details>
              {current && r.decision === "ACCEPT" && response(r.formSnapshot, r, true)}
            </article>
          );
        })}
      </section>
    </div>
  );
}
