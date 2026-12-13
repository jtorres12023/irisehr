"use client";
import { demoPolicy } from "@/lib/clinical-messaging/contract";
import type { messagingSettings } from "@/lib/clinical-messaging/service";
import { ClinicalMessageForm } from "./clinical-message-form";
export function ClinicalMessageSettings({
  rows,
}: {
  rows: Awaited<ReturnType<typeof messagingSettings>>;
}) {
  const p = rows[0] ?? demoPolicy;
  return (
    <div className="stack">
      <p className="notice">
        Messaging starts disabled. Review clinic-specific response expectations and urgent-use
        instructions before enabling adult self-service messages. There is no automatic clinical
        triage, monitored emergency channel, email or text delivery.
      </p>
      <section className="card padded stack">
        <h2>Patient-facing messaging guidance</h2>
        <ClinicalMessageForm
          key={rows[0]?.id ?? "default"}
          mode="POLICY"
          payload={(fd) => ({
            version: rows[0]?.version ?? 0,
            enabled: fd.get("enabled") === "on",
            responseExpectation: String(fd.get("responseExpectation")),
            urgentGuidance: String(fd.get("urgentGuidance")),
            reason: String(fd.get("reason")),
          })}
          confirmation="I reviewed availability, response expectations and urgent-use guidance for this practice."
          submit="Save messaging policy"
        >
          <label className="check">
            <input name="enabled" type="checkbox" defaultChecked={p.enabled} />
            Enable adult patient clinical messaging
          </label>
          <label>
            Expected response time
            <textarea
              aria-label="Expected response time"
              name="responseExpectation"
              required
              minLength={10}
              maxLength={2000}
              rows={3}
              defaultValue={p.responseExpectation}
            />
          </label>
          <label>
            Urgent-use guidance
            <textarea
              aria-label="Urgent-use guidance"
              name="urgentGuidance"
              required
              minLength={10}
              maxLength={2000}
              rows={3}
              defaultValue={p.urgentGuidance}
            />
          </label>
          <label>
            Private policy change reason
            <input name="reason" required minLength={3} maxLength={2000} />
          </label>
        </ClinicalMessageForm>
      </section>
      <section className="card padded stack">
        <h2>Policy version history</h2>
        {rows.length === 0 ? (
          <p>No adopted policy. The editable demo defaults above are not active.</p>
        ) : (
          rows.map((r) => (
            <details key={r.id}>
              <summary>
                Version {r.version} · {r.enabled ? "Enabled" : "Paused"} ·{" "}
                {r.createdAt.toISOString()}
              </summary>
              <p>{r.responseExpectation}</p>
              <p>{r.urgentGuidance}</p>
              <p>
                {r.actorName} · {r.reason}
              </p>
            </details>
          ))
        )}
      </section>
    </div>
  );
}
