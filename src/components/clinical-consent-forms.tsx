"use client";
import type { consentForms } from "@/lib/clinical-portal/service";
import { ClinicalPortalForm } from "./clinical-portal-form";
export function ClinicalConsentForms({ rows }: { rows: Awaited<ReturnType<typeof consentForms>> }) {
  const latest = rows.filter(
    (f) => !rows.some((n) => n.formId === f.formId && n.version > f.version),
  );
  function editor(f: (typeof rows)[number] | null) {
    return (
      <ClinicalPortalForm
        key={f?.id ?? "new"}
        mode="FORM"
        payload={(fd) => ({
          formId: f?.formId ?? "",
          version: f?.version ?? 0,
          code: String(fd.get("code")),
          title: String(fd.get("title")),
          purpose: String(fd.get("purpose")),
          body: String(fd.get("body")),
          active: fd.get("active") === "on",
          reason: String(fd.get("reason")),
        })}
        confirmation="I reviewed the exact text, purpose and availability of this clinic-authored form version."
        submit={f ? "Save new form version" : "Create form"}
      >
        <div className="form-grid">
          <label>
            Stable code
            <input
              name="code"
              required
              pattern="[A-Z0-9][A-Z0-9._-]*"
              maxLength={40}
              defaultValue={f?.code}
              readOnly={!!f}
            />
          </label>
          <label>
            Title
            <input name="title" required minLength={3} maxLength={160} defaultValue={f?.title} />
          </label>
        </div>
        <label>
          Purpose
          <textarea
            name="purpose"
            required
            minLength={3}
            maxLength={1000}
            defaultValue={f?.purpose}
          />
        </label>
        <label>
          Exact patient-facing form text
          <textarea
            name="body"
            required
            minLength={10}
            maxLength={30000}
            rows={10}
            defaultValue={f?.body}
          />
        </label>
        <label className="check">
          <input name="active" type="checkbox" defaultChecked={f?.active ?? true} />
          Offer this version to adult self-service patients
        </label>
        <label>
          Private change reason
          <input name="reason" required minLength={3} maxLength={2000} />
        </label>
      </ClinicalPortalForm>
    );
  }
  return (
    <div className="stack">
      <div className="notice">
        Create clinic-authored forms for review before use. Versions and patient decisions are
        preserved. A new version requires its own response; retirement stops new acceptance while
        preserving earlier decisions and withdrawal.
      </div>
      <details className="card padded">
        <summary>Create a consent form</summary>
        {editor(null)}
      </details>
      {latest.length === 0 && <p>No consent forms configured.</p>}
      {latest.map((f) => (
        <section key={f.id} className="card padded stack">
          <h2>{f.title}</h2>
          <p>
            {f.code} · Version {f.version} · {f.active ? "Offered to patients" : "Retired"}
          </p>
          <details>
            <summary>Edit / retire by creating a new version</summary>
            {editor(f)}
          </details>
          <details>
            <summary>Version history</summary>
            {rows
              .filter((v) => v.formId === f.formId)
              .map((v) => (
                <article key={v.id}>
                  <h3>
                    Version {v.version} · {v.active ? "Active" : "Retired"}
                  </h3>
                  <p>
                    {v.title} · {v.purpose}
                  </p>
                  <p className="preserve-whitespace">{v.body}</p>
                  <p>
                    {v.actorName} · {v.createdAt.toISOString()} · {v.reason}
                  </p>
                </article>
              ))}
          </details>
        </section>
      ))}
    </div>
  );
}
