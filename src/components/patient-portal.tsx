"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { portalAction, portalLogoutAction } from "@/app/portal-actions";
import type { PortalWorkspace } from "@/lib/portal/service";
import { money, moneyInput } from "@/lib/billing/contract";
import { ChartTabs } from "./chart-tabs";
import { Badge } from "./ui";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
export function PatientPortal({ initial }: { initial: PortalWorkspace }) {
  const [w, setW] = useState(initial),
    [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [dirtyForms, setDirtyForms] = useState<Record<string, boolean>>({}),
    [scenario, setScenario] = useState("SUCCEEDED");
  const keys = useRef(new Map<string, string>());
  const preferenceEditVersion = useRef(initial.preferences.version);
  useUnsavedPatientChanges(Object.values(dirtyForms).some(Boolean));
  function markDirty(id: string) {
    setDirtyForms((current) => ({ ...current, [id]: true }));
  }
  async function run(op: string, input: Record<string, unknown>) {
    setPending(true);
    setError("");
    setMessage("");
    const fingerprint = JSON.stringify({ op, input });
    if (!keys.current.has(fingerprint)) keys.current.set(fingerprint, crypto.randomUUID());
    try {
      const r = await portalAction(op, { ...input, operationKey: keys.current.get(fingerprint) });
      if (!r.ok) {
        setError(r.error);
        return false;
      }
      setW(r.workspace);
      const cleared =
        op === "THREAD"
          ? "new-thread"
          : op === "PREFERENCES"
            ? "preferences"
            : op === "MESSAGE"
              ? String(input.threadId)
              : undefined;
      if (cleared) setDirtyForms((current) => ({ ...current, [cleared]: false }));
      if (["PAYMENT", "THREAD"].includes(op)) keys.current.delete(fingerprint);
      setMessage(
        op === "PAYMENT"
          ? "Sandbox payment prepared. Confirm the original attempt below; no real money is collected."
          : op === "SIMULATE"
            ? "Payment result updated. Review the original attempt below."
            : op === "PREFERENCES"
              ? "Billing notification choices saved."
              : op === "THREAD"
                ? "Your billing request was recorded for practice review."
                : op === "MESSAGE"
                  ? "Your message was added to the request."
                  : op === "REFRESH"
                    ? "Account refreshed."
                    : "Payment attempt cancelled before simulation.",
      );
      return true;
    } catch {
      setError(
        "Connection unavailable. Retry unchanged details or sign in again. Do not start another payment if its outcome is uncertain.",
      );
      return false;
    } finally {
      setPending(false);
    }
  }
  const hasPending = w.payments.some((p) =>
    ["CREATED", "UNKNOWN", "REQUIRES_REVIEW"].includes(p.status),
  );
  return (
    <div className="billing-stack">
      <div className="portal-title">
        <div>
          <span className="eyebrow">{w.practiceName}</span>
          <h1>Hello, {w.name}</h1>
          <p>Your billing account</p>
          <Link href="/portal/intake" className="button secondary">
            Previsit intake
          </Link>
          <Link href="/portal/clinical" className="button secondary">
            Documents &amp; consent
          </Link>
          <Link href="/portal/messages" className="button secondary">
            Clinical messages
          </Link>
        </div>
        <button
          className="button secondary"
          disabled={pending}
          onClick={() => void run("REFRESH", {})}
        >
          Refresh account
        </button>
        <form action={portalLogoutAction} data-workspace-navigation="true">
          <button className="button secondary">Sign out of portal</button>
        </form>
      </div>
      <p className="notice">
        Synthetic sandbox account. No real payment is collected or message sent externally. For
        urgent clinical concerns, contact your care team directly.
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="notice">
          {message}
        </p>
      )}
      <ChartTabs
        label="Patient portal sections"
        sections={[
          {
            id: "account",
            label: "Account & payments",
            content: (
              <div className="billing-stack">
                <section className="card padded">
                  <h2>Current account</h2>
                  <div className="billing-metrics">
                    <div>
                      <span>Additional payment requested</span>
                      <strong>{money(w.summary.requestedMinor)}</strong>
                    </div>
                    <div>
                      <span>Confirmed patient balances</span>
                      <strong>{money(w.summary.patientMinor)}</strong>
                    </div>
                    <div>
                      <span>Insurance pending · excluded</span>
                      <strong>{money(w.summary.insuranceMinor)}</strong>
                    </div>
                    <div>
                      <span>Available credit</span>
                      <strong>{money(w.summary.creditMinor)}</strong>
                    </div>
                    <div>
                      <span>Disputed / on hold</span>
                      <strong>{money(w.summary.heldMinor)}</strong>
                    </div>
                    <div>
                      <span>Deferred by arrangements</span>
                      <strong>{money(w.summary.deferredMinor)}</strong>
                    </div>
                  </div>
                  <p>
                    Available credit reduces the additional amount requested. The practice can apply
                    it to invoice balances. Insurance-pending and held amounts are excluded from
                    portal payments.
                  </p>
                </section>
                <section className="card padded">
                  <h2>Sandbox payment</h2>
                  <p>
                    No card or bank details are requested. Payments are checked against the current
                    balance and payment arrangements.
                  </p>
                  <form
                    className="billing-form"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const f = e.currentTarget;
                      if (
                        await run("PAYMENT", {
                          sourceFingerprint: w.sourceFingerprint,
                          amount: String(new FormData(f).get("amount") || ""),
                        })
                      )
                        f.reset();
                    }}
                  >
                    <fieldset disabled={pending || hasPending || w.summary.requestedMinor <= 0}>
                      <label>
                        Payment amount (USD, optional)
                        <input
                          name="amount"
                          inputMode="decimal"
                          placeholder={moneyInput(w.summary.requestedMinor)}
                          maxLength={20}
                        />
                      </label>
                      <button className="button primary">Prepare sandbox payment</button>
                    </fieldset>
                  </form>
                  {hasPending && (
                    <p className="notice">
                      An original payment attempt is open or needs review. Resolve it before
                      creating another.
                    </p>
                  )}
                  {w.payments.map((p) => (
                    <article className="portal-thread" key={p.id}>
                      <div className="billing-row">
                        <strong>
                          {money(p.amountMinor)} · {new Date(p.createdAt).toLocaleString()}
                        </strong>
                        <Badge status={p.status} />
                      </div>
                      {p.reason && <p>{p.reason}</p>}
                      {p.reversed && (
                        <p className="notice">
                          This payment record was reversed by the practice. Its original receipt is
                          preserved.
                        </p>
                      )}
                      {p.status === "CREATED" && (
                        <fieldset disabled={pending}>
                          <details>
                            <summary>Sandbox test outcome</summary>
                            <label>
                              Simulation result
                              <select
                                aria-label="Simulation result"
                                value={scenario}
                                onChange={(e) => setScenario(e.target.value)}
                              >
                                <option value="SUCCEEDED">Simulated success</option>
                                <option value="DECLINED">Simulated decline</option>
                                <option value="TIMEOUT">Uncertain outcome</option>
                                <option value="MISMATCH">Mismatched amount</option>
                                <option value="INVALID_SIGNATURE">
                                  Invalid callback signature
                                </option>
                              </select>
                            </label>
                          </details>
                          <div className="billing-actions">
                            <button
                              className="button primary"
                              onClick={() =>
                                void run("SIMULATE", { intentId: p.id, scenario, lookup: false })
                              }
                            >
                              Run sandbox payment
                            </button>
                            <button
                              className="button secondary"
                              onClick={() => void run("CANCEL", { intentId: p.id })}
                            >
                              Cancel uncompleted attempt
                            </button>
                          </div>
                        </fieldset>
                      )}
                      {p.status === "UNKNOWN" && (
                        <button
                          className="button secondary"
                          disabled={pending}
                          onClick={() =>
                            void run("SIMULATE", {
                              intentId: p.id,
                              scenario: "SUCCEEDED",
                              lookup: true,
                            })
                          }
                        >
                          Check original payment
                        </button>
                      )}
                      {p.receiptEntryId && (
                        <a
                          href={`/api/portal/documents/receipt/${p.receiptEntryId}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Original payment receipt
                        </a>
                      )}
                    </article>
                  ))}
                </section>
                <section className="card padded">
                  <h2>Your invoices</h2>
                  {w.invoices.map((i) => (
                    <details key={i.id}>
                      <summary>
                        {i.number} · {i.status.toLowerCase()} · Patient {money(i.patientMinor)} ·
                        Insurance pending {money(i.insuranceMinor)}
                      </summary>
                      {i.services.map((l, n) => (
                        <p key={n}>
                          {l.date} · {l.description} · {l.units} units · Billed{" "}
                          {money(l.billedMinor)}
                        </p>
                      ))}
                    </details>
                  ))}
                </section>
              </div>
            ),
          },
          {
            id: "documents",
            label: "Statements & receipts",
            content: (
              <div className="billing-stack">
                <section className="card padded">
                  <h2>Statements · latest 50</h2>
                  <p>
                    Statements preserve balances when issued. Current account amounts are checked
                    again for every payment.
                  </p>
                  {!w.statements.length && <p>No statements have been issued yet.</p>}
                  {w.statements.map((s) => (
                    <div className="billing-row" key={s.id}>
                      <div>
                        <strong>{s.number}</strong>
                        <p>
                          {new Date(s.createdAt).toLocaleDateString()} · Originally requested{" "}
                          {money(s.requestedMinor)}
                          {s.stale ? " · Older account snapshot" : ""}
                        </p>
                        <Badge status={s.status} />
                      </div>
                      {s.status === "ISSUED" && (
                        <a
                          href={`/api/portal/documents/statement/${s.id}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          View statement PDF
                        </a>
                      )}
                    </div>
                  ))}
                </section>
                <section className="card padded">
                  <h2>Payment receipts</h2>
                  {!w.receipts.length && <p>No payment receipts yet.</p>}
                  {w.receipts.map((r) => (
                    <div className="billing-row" key={r.id}>
                      <div>
                        <strong>
                          {r.number} · {money(r.amountMinor)}
                        </strong>
                        <p>
                          {new Date(r.createdAt).toLocaleString()}
                          {r.reversed ? " · Record reversed by the practice" : ""}
                        </p>
                      </div>
                      <a
                        href={`/api/portal/documents/receipt/${r.id}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        View receipt PDF
                      </a>
                    </div>
                  ))}
                </section>
              </div>
            ),
          },
          {
            id: "questions",
            label: "Billing questions",
            content: (
              <div className="billing-stack">
                <section className="card padded">
                  <h2>Ask about your account</h2>
                  <p>
                    For billing only. Do not include card numbers, bank details or urgent clinical
                    requests. A dispute places the selected invoice's patient balance on hold until
                    staff review.
                  </p>
                  <form
                    className="billing-form"
                    onChange={() => markDirty("new-thread")}
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const f = e.currentTarget,
                        v = new FormData(f);
                      if (
                        await run("THREAD", {
                          kind: v.get("kind"),
                          invoiceId: String(v.get("invoiceId") || ""),
                          subject: v.get("subject"),
                          message: v.get("message"),
                          holdConfirmed: v.get("hold") === "on",
                        })
                      )
                        f.reset();
                    }}
                  >
                    <fieldset disabled={pending}>
                      <label>
                        Request type
                        <select aria-label="Request type" name="kind">
                          <option value="QUESTION">Billing question</option>
                          <option value="DISPUTE">Dispute a patient balance</option>
                        </select>
                      </label>
                      <label>
                        Related invoice
                        <select aria-label="Related invoice" name="invoiceId">
                          <option value="">General account question</option>
                          {w.invoices
                            .filter((i) => i.status === "ISSUED")
                            .map((i) => (
                              <option key={i.id} value={i.id}>
                                {i.number} · Patient {money(i.patientMinor)}
                              </option>
                            ))}
                        </select>
                      </label>
                      <label>
                        Subject
                        <input name="subject" required minLength={3} maxLength={120} />
                      </label>
                      <label>
                        Your billing message
                        <textarea name="message" required minLength={3} maxLength={2000} />
                      </label>
                      <label className="billing-check">
                        <input name="hold" type="checkbox" />
                        For a dispute, place this invoice's patient balance on hold for staff review
                      </label>
                      <button className="button primary">Submit billing request</button>
                    </fieldset>
                  </form>
                </section>
                {w.threads.map((t) => (
                  <section className="card padded" key={t.id}>
                    <div className="billing-row">
                      <h2>{t.subject}</h2>
                      <Badge status={t.status} />
                    </div>
                    {t.invoiceNumber && <p>{t.invoiceNumber}</p>}
                    {t.messages.map((m) => (
                      <p key={m.id} className="portal-message">
                        <strong>{m.sender === "PATIENT" ? "You" : "Practice"}</strong> ·{" "}
                        {new Date(m.createdAt).toLocaleString()}
                        <br />
                        {m.body}
                      </p>
                    ))}
                    {t.status !== "RESOLVED" && (
                      <form
                        className="billing-form"
                        onChange={() => markDirty(t.id)}
                        onSubmit={async (e) => {
                          e.preventDefault();
                          const f = e.currentTarget;
                          if (
                            await run("MESSAGE", {
                              threadId: t.id,
                              version: t.version,
                              message: new FormData(f).get("message"),
                            })
                          )
                            f.reset();
                        }}
                      >
                        <fieldset disabled={pending}>
                          <label>
                            Add a billing message
                            <textarea name="message" required minLength={3} maxLength={2000} />
                          </label>
                          <button className="button secondary">Add message to request</button>
                        </fieldset>
                      </form>
                    )}
                  </section>
                ))}
              </div>
            ),
          },
          {
            id: "preferences",
            label: "Contact choices",
            content: (
              <section className="card padded">
                <h2>Billing notification choices</h2>
                <p>
                  Email {w.preferences.emailMasked} · Phone {w.preferences.phoneMasked}. Contact the
                  practice to change these details.
                </p>
                <form
                  className="billing-form"
                  key={
                    dirtyForms.preferences ? preferenceEditVersion.current : w.preferences.version
                  }
                  onChange={() => {
                    if (!dirtyForms.preferences)
                      preferenceEditVersion.current = w.preferences.version;
                    markDirty("preferences");
                  }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    void run("PREFERENCES", {
                      version: dirtyForms.preferences
                        ? preferenceEditVersion.current
                        : w.preferences.version,
                      email: f.get("email"),
                      sms: f.get("sms"),
                      confirmed: f.get("confirmed") === "on",
                    });
                  }}
                >
                  <fieldset disabled={pending}>
                    <label>
                      Email billing notifications
                      <select
                        name="email"
                        aria-label="Email billing notifications"
                        defaultValue={w.preferences.email}
                      >
                        {["UNKNOWN", "GRANTED", "REVOKED"].map((s) => (
                          <option key={s}>{s}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      SMS billing notifications
                      <select
                        name="sms"
                        aria-label="SMS billing notifications"
                        defaultValue={w.preferences.sms}
                      >
                        {["UNKNOWN", "GRANTED", "REVOKED"].map((s) => (
                          <option key={s}>{s}</option>
                        ))}
                      </select>
                    </label>
                    <label className="billing-check">
                      <input type="checkbox" name="confirmed" />I confirm my contact choices and
                      agree to the billing notifications I selected
                    </label>
                    <button className="button secondary">Save contact choices</button>
                  </fieldset>
                </form>
                <p className="muted">
                  Notification delivery remains a local simulation. Opting out does not remove
                  statements or change your balance.
                </p>
              </section>
            ),
          },
        ]}
      />
    </div>
  );
}
