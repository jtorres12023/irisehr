"use client";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { payTimeAction } from "@/app/pay-time-actions";
import type { PayTimeWorkspace as W } from "@/lib/time-clock/pay-workspace";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
import { OvertimeSummary } from "./overtime-summary";
export function OvertimePolicy({ w }: { w: W }) {
  const router = useRouter(),
    [busy, start] = useTransition(),
    [error, setError] = useState(""),
    [dirty, setDirty] = useState(false);
  const retry = useRef<{ fingerprint: string; key: string } | null>(null);
  useUnsavedPatientChanges(dirty);
  const last = w.policies.at(-1);
  return (
    <section className="card padded billing-stack">
      <h2>Workweek & pay-hour policy</h2>
      <p>
        Explicit employee assignments; no policy is inferred from job title or salary. This demo
        classifies hours only, without wage rates or payments.
      </p>
      <OvertimeSummary evidence={w.currentOvertime} />
      {w.manager && (
        <details>
          <summary>
            {last ? "Revise employee pay-hour policy" : "Assign employee pay-hour policy"}
          </summary>
          <p>
            Policy changes begin on a complete fixed 168-hour boundary. Enter explicit UTC or offset
            timestamps. Review all employment hours, locations and applicable rules before
            confirming scope. Daily overtime, double-time and cross-practice aggregation are
            unsupported; select the unresolved option when needed.
          </p>
          {error && (
            <p role="alert" className="notice">
              {error}
            </p>
          )}
          <form
            className="billing-form"
            onChange={() => setDirty(true)}
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget,
                d = new FormData(form);
              const data = {
                userId: w.userId,
                version: last?.version || 0,
                effectiveAt: String(d.get("effectiveAt")),
                anchorAt: String(d.get("anchorAt")),
                timezone: String(d.get("timezone")),
                employerName: String(d.get("employerName")),
                scopeConfirmed: d.get("scopeConfirmed") === "on",
                locationIds: d.getAll("locations").map(String),
                eligibility: String(d.get("eligibility")),
                breakTreatment: String(d.get("breakTreatment")),
                warningHours: Number(d.get("warningHours")),
                reason: String(d.get("reason")),
                reviewed: d.get("reviewed") === "on",
              };
              const fingerprint = JSON.stringify(data);
              if (retry.current?.fingerprint !== fingerprint)
                retry.current = { fingerprint, key: crypto.randomUUID() };
              const operationKey = retry.current.key;
              start(async () => {
                setError("");
                try {
                  const r = await payTimeAction("POLICY", { ...data, operationKey });
                  if (!r.ok) {
                    setError(r.error);
                    return;
                  }
                  retry.current = null;
                  setDirty(false);
                  router.refresh();
                } catch {
                  setError(
                    "Connection lost. Retry unchanged details or refresh to check the saved version.",
                  );
                }
              });
            }}
          >
            <label>
              Employer name
              <input
                name="employerName"
                required
                minLength={2}
                maxLength={120}
                defaultValue={last?.employerName || w.practiceName}
              />
            </label>
            <label>
              Effective workweek start (with offset)
              <input
                name="effectiveAt"
                required
                defaultValue={last?.effectiveAt || w.policyDefaultAnchor}
              />
            </label>
            <label>
              Fixed workweek anchor (with offset)
              <input
                name="anchorAt"
                required
                defaultValue={last?.anchorAt || w.policyDefaultAnchor}
              />
            </label>
            <label>
              Display timezone
              <input name="timezone" required defaultValue={last?.timezone || w.timezone} />
            </label>
            <label>
              Employee overtime eligibility
              <select name="eligibility" defaultValue={last?.eligibility || "UNKNOWN"}>
                <option value="UNKNOWN">Unreviewed eligibility</option>
                <option value="ELIGIBLE">Reviewed · weekly overtime eligible</option>
                <option value="EXEMPT">Reviewed · exempt from this weekly rule</option>
                <option value="UNSUPPORTED">Other applicable rules · unresolved</option>
              </select>
            </label>
            <label>
              Recorded break compensation
              <select name="breakTreatment" defaultValue={last?.breakTreatment || "UNREVIEWED"}>
                <option value="UNREVIEWED">Unreviewed break treatment</option>
                <option value="PAID">All recorded breaks count as paid eligible time</option>
                <option value="UNPAID">All recorded breaks reviewed as non-compensable</option>
              </select>
            </label>
            <label>
              Approaching-threshold warning (hours)
              <input
                name="warningHours"
                type="number"
                required
                min={1}
                max={40}
                step={1}
                defaultValue={last?.warningHours || 36}
              />
            </label>
            <label>
              Employer clinic locations
              <select
                name="locations"
                multiple
                required
                size={Math.min(5, Math.max(2, w.policyLocations.length))}
                defaultValue={last?.locationIds || w.policyLocations.map((l) => l.id)}
              >
                {w.policyLocations.map((l) => (
                  <option value={l.id} key={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="billing-check">
              <input
                name="scopeConfirmed"
                type="checkbox"
                defaultChecked={last?.scopeConfirmed || false}
              />
              I reviewed employer scope: all this employee’s hours are within this practice and the
              selected clinics
            </label>
            <p>
              The synthetic weekly rule counts actual work plus reviewed paid breaks above 40 hours.
              It excludes paid non-worked leave and premium designations. Mixed or conditional break
              treatment is unsupported; keep the policy unresolved until supported.
            </p>
            <label>
              Policy review reason
              <input name="reason" required minLength={3} maxLength={1000} />
            </label>
            <label className="billing-check">
              <input name="reviewed" type="checkbox" required />I reviewed eligibility, scope, break
              treatment and effective boundaries
            </label>
            <button className="button" disabled={busy}>
              {busy ? "Saving…" : "Save pay-hour policy"}
            </button>
          </form>
        </details>
      )}
      <details>
        <summary>Policy assignment history · {w.policies.length} versions</summary>
        {[...w.policies].reverse().map((p) => (
          <article key={p.id}>
            <h3>
              Version {p.version} · effective {p.effectiveAt}
            </h3>
            <p>
              {p.employerName} · {p.eligibility} · breaks {p.breakTreatment} · scope{" "}
              {p.scopeConfirmed ? "reviewed" : "unresolved"} · anchor {p.anchorAt} · {p.timezone}
            </p>
            <p>
              {p.actorName} · {p.createdAt} · {p.reason}
            </p>
          </article>
        ))}
      </details>
    </section>
  );
}
