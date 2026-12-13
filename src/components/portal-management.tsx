"use client";
import { useState } from "react";
import Link from "next/link";
import { portalStaffAction } from "@/app/portal-actions";
import type { portalManagement } from "@/lib/portal/service";
import { PageHeading, Badge } from "./ui";
import { money } from "@/lib/billing/contract";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
export function PortalManagement({
  initial,
}: {
  initial: Awaited<ReturnType<typeof portalManagement>>;
}) {
  const [w, setW] = useState(initial),
    [invite, setInvite] = useState<{ url: string; loginId: string; expiresAt: string } | null>(
      null,
    ),
    [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [dirtyForms, setDirtyForms] = useState<Record<string, boolean>>({});
  useUnsavedPatientChanges(Object.values(dirtyForms).some(Boolean));
  function markDirty(id: string) {
    setDirtyForms((current) => ({ ...current, [id]: true }));
  }
  async function run(op: string, input: Record<string, unknown>) {
    setPending(true);
    setError("");
    setMessage("");
    try {
      const r = await portalStaffAction(op, w.patient.id, input);
      if (!r.ok) {
        setError(r.error);
        return false;
      }
      setW(r.workspace);
      const cleared =
        op === "REPLY"
          ? String(input.threadId)
          : op === "CLOSE_REVIEW"
            ? String(input.intentId)
            : undefined;
      if (cleared) setDirtyForms((current) => ({ ...current, [cleared]: false }));
      setInvite(r.invite || null);
      setMessage(
        op === "INVITE"
          ? "Activation link created. Copy it now; the token is not stored in readable form."
          : op === "DISABLE"
            ? "Portal access disabled and sessions revoked."
            : op === "REPLY"
              ? "Reply published in the patient portal. Review any associated hold separately in Follow-up."
              : "Local payment review closed; no funds moved.",
      );
      return true;
    } catch {
      setError(
        "Connection unavailable. Review the current workspace before repeating this operation.",
      );
      return false;
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="billing-stack">
      <PageHeading
        title={`${w.patient.name} · Portal access`}
        description="Direct adult access, published billing questions, and sandbox payment review."
        action={
          <Link href={`/patients/${w.patient.id}/checkout`} className="button secondary">
            Checkout & follow-up
          </Link>
        }
      />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      <section className="card padded">
        <h2>Verified patient access</h2>
        <p>Current patient email: {w.patient.email || "Not recorded"}</p>
        <p>
          {w.access
            ? `${w.access.loginId} · ${w.access.status.toLowerCase()} · verified contact ${w.access.email}`
            : "No portal access issued"}
        </p>
        {w.access && w.access.identityVersion !== w.patient.demographicsVersion && (
          <p className="notice">
            Patient details changed. Verify identity and issue a replacement activation link.
          </p>
        )}
        <form
          className="billing-form"
          onSubmit={async (e) => {
            e.preventDefault();
            const f = e.currentTarget;
            if (
              await run("INVITE", {
                demographicsVersion: w.patient.demographicsVersion,
                identityVerified: true,
              })
            )
              f.reset();
          }}
        >
          <fieldset disabled={pending || !w.patient.adult}>
            <label className="billing-check">
              <input type="checkbox" required />I verified this adult patient and current email;
              this replaces any existing portal access
            </label>
            <button className="button primary">Issue activation link</button>
          </fieldset>
        </form>
        {!w.patient.adult && (
          <p>Dependent/proxy access is not supported; direct activation is unavailable.</p>
        )}
        {invite && (
          <div className="notice">
            <label>
              Activation link
              <input readOnly value={invite.url} />
            </label>
            <p>
              Portal access ID: <strong>{invite.loginId}</strong> · Expires{" "}
              {new Date(invite.expiresAt).toLocaleString()}
            </p>
            <a href={invite.url} target="_blank" rel="noreferrer">
              Open local activation
            </a>
            <p>Share through a verified channel outside this prototype. No email was sent.</p>
          </div>
        )}
        {w.access && w.access.status !== "DISABLED" && (
          <form
            className="billing-form"
            onSubmit={(e) => {
              e.preventDefault();
              void run("DISABLE", {});
            }}
          >
            <label className="billing-check">
              <input type="checkbox" required />
              Revoke current portal access and flag pending sandbox payments for review
            </label>
            <button className="button secondary" disabled={pending}>
              Disable portal access
            </button>
          </form>
        )}
      </section>
      <section className="card padded">
        <h2>Billing questions & disputes</h2>
        {!w.threads.length && <p>No patient requests yet.</p>}
        {w.threads.map((t) => (
          <article className="portal-thread" key={t.id}>
            <div className="billing-row">
              <strong>
                {t.subject} · {t.kind.toLowerCase()}
              </strong>
              <Badge status={t.status} />
            </div>
            {t.messages.map((m) => (
              <p className="portal-message" key={m.id}>
                <strong>{m.sender === "PATIENT" ? "Patient" : m.actorName}</strong> ·{" "}
                {new Date(m.createdAt).toLocaleString()}
                <br />
                {m.body}
              </p>
            ))}
            <form
              className="billing-form"
              onChange={() => markDirty(t.id)}
              onSubmit={async (e) => {
                e.preventDefault();
                const f = e.currentTarget,
                  v = new FormData(f);
                if (
                  await run("REPLY", {
                    threadId: t.id,
                    version: t.version,
                    status: v.get("status"),
                    message: v.get("message"),
                  })
                )
                  f.reset();
              }}
            >
              <fieldset disabled={pending}>
                <label>
                  Request status
                  <select
                    name="status"
                    aria-label={`Request status ${t.id}`}
                    defaultValue={t.status}
                  >
                    {["OPEN", "IN_PROGRESS", "RESOLVED"].map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Patient-visible reply
                  <textarea name="message" required minLength={3} maxLength={2000} />
                </label>
                <label className="billing-check">
                  <input type="checkbox" required />
                  Publish this reply to the patient's portal
                </label>
                <button className="button secondary">Publish portal reply</button>
              </fieldset>
            </form>
          </article>
        ))}
      </section>
      <section className="card padded">
        <h2>Sandbox payment attempts</h2>
        {!w.payments.length && <p>No attempts yet.</p>}
        {w.payments.map((i) => (
          <article className="portal-thread" key={i.id}>
            <div className="billing-row">
              <strong>
                {money(i.amountMinor)} · {new Date(i.createdAt).toLocaleString()}
              </strong>
              <Badge status={i.status} />
            </div>
            <p>{i.reason}</p>
            {i.status === "REQUIRES_REVIEW" && !w.canReviewPayments && (
              <p>An administrator must reconcile this sandbox payment.</p>
            )}
            {i.receiptEntryId && (
              <a href={`/api/billing/receipt/${i.receiptEntryId}/pdf`}>Original receipt</a>
            )}
            {i.status === "REQUIRES_REVIEW" && w.canReviewPayments && (
              <form
                className="billing-form"
                onChange={() => markDirty(i.id)}
                onSubmit={async (e) => {
                  e.preventDefault();
                  const f = e.currentTarget;
                  if (
                    await run("CLOSE_REVIEW", {
                      intentId: i.id,
                      reason: new FormData(f).get("reason"),
                      confirmed: true,
                    })
                  )
                    f.reset();
                }}
              >
                <fieldset disabled={pending}>
                  <label>
                    Payment review resolution note
                    <textarea name="reason" required minLength={3} maxLength={1000} />
                  </label>
                  <label className="billing-check">
                    <input type="checkbox" required />
                    Close this local simulation review only; no refund or external cancellation
                    occurs
                  </label>
                  <button className="button secondary">Close sandbox payment review</button>
                </fieldset>
              </form>
            )}
          </article>
        ))}
      </section>
    </div>
  );
}
