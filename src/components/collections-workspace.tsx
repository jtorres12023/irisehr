"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { collectionsAction } from "@/app/collections-actions";
import { money, moneyInput } from "@/lib/billing/contract";
import {
  taskKinds,
  taskStatuses,
  taskLabels,
  activeTask,
  agingLabels,
  consentStatuses,
  type CheckoutWorkspace as Workspace,
  type TaskView,
} from "@/lib/collections/contract";
import { ChartTabs } from "./chart-tabs";
import { LedgerPanel } from "./billing-ledger";
import { PageHeading, Badge } from "./ui";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
type Run = (
  operation: string,
  input: Record<string, unknown>,
) => Promise<{ id?: string; workspace: Workspace } | null>;
function TaskEditor({
  w,
  task,
  run,
  pending,
}: {
  w: Workspace;
  task?: TaskView;
  run: Run;
  pending: boolean;
}) {
  const [kind, setKind] = useState(task?.kind || "PATIENT_FOLLOWUP"),
    [dirty, setDirty] = useState(false),
    [version, setVersion] = useState(task?.version || 0);
  useUnsavedPatientChanges(dirty);
  useEffect(() => {
    if (!dirty) setVersion(task?.version || 0);
  }, [task?.version, dirty]);
  return (
    <details className="card padded">
      <summary>
        {task
          ? `${task.title} · ${taskLabels[task.kind as keyof typeof taskLabels]}`
          : "Add follow-up task"}
      </summary>
      {task && (
        <p>
          {task.assigneeName || "Unassigned"} · Next action {task.dueOn} ·{" "}
          <Badge status={task.status} />
          {task.installmentMinor ? ` · Installment ${money(task.installmentMinor)}` : ""}
        </p>
      )}
      <form
        className="billing-form"
        onChange={() => setDirty(true)}
        onSubmit={async (e) => {
          e.preventDefault();
          const f = e.currentTarget,
            v = new FormData(f);
          const result = await run("TASK", {
            taskId: task?.id,
            version,
            collectionsVersion: w.patient.collectionsVersion,
            task: {
              invoiceId: task?.invoiceId || String(v.get("invoiceId") || ""),
              kind: task?.kind || kind,
              status: String(v.get("status")),
              title: v.get("title"),
              note: v.get("note"),
              dueOn: v.get("dueOn"),
              installment: kind === "PAYMENT_ARRANGEMENT" ? String(v.get("installment") || "") : "",
              assigneeId: String(v.get("assigneeId") || ""),
            },
          });
          if (result) {
            setDirty(false);
            const saved = result.workspace.tasks.find((t) => t.id === result.id);
            setVersion(task ? saved!.version : 0);
            if (!task) {
              f.reset();
              setKind("PATIENT_FOLLOWUP");
            }
          }
        }}
      >
        <fieldset disabled={pending}>
          <div className="billing-fields">
            <label>
              Task kind
              <select
                name="kind"
                aria-label={task ? `Task kind ${task.id}` : "Task kind"}
                value={kind}
                disabled={!!task}
                onChange={(e) => setKind(e.target.value)}
              >
                {taskKinds.map((k) => (
                  <option key={k} value={k}>
                    {taskLabels[k]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Invoice
              <select
                name="invoiceId"
                aria-label={task ? `Task invoice ${task.id}` : "Task invoice"}
                defaultValue={task?.invoiceId || ""}
                disabled={!!task}
              >
                <option value="">Patient account</option>
                {w.account.invoices
                  .filter((i) => i.number)
                  .map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.number} · {i.status.toLowerCase()}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Status
              <select
                name="status"
                aria-label={task ? `Task status ${task.id}` : "Task status"}
                defaultValue={task?.status || "OPEN"}
              >
                {taskStatuses.map((s) => (
                  <option key={s} value={s}>
                    {s.toLowerCase().replaceAll("_", " ")}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Assigned staff
              <select
                name="assigneeId"
                aria-label={task ? `Assigned staff ${task.id}` : "Assigned staff"}
                defaultValue={task?.assigneeId || ""}
              >
                <option value="">Unassigned</option>
                {task?.assigneeId && !w.staff.some((s) => s.id === task.assigneeId) && (
                  <option value={task.assigneeId}>{task.assigneeName} · inactive</option>
                )}
                {w.staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Next action date
              <input type="date" name="dueOn" required defaultValue={task?.dueOn || w.today} />
            </label>
            {kind === "PAYMENT_ARRANGEMENT" && (
              <label>
                Agreed installment (USD)
                <input
                  name="installment"
                  inputMode="decimal"
                  required
                  defaultValue={task?.installmentMinor ? moneyInput(task.installmentMinor) : ""}
                />
              </label>
            )}
          </div>
          <label>
            Task title
            <input
              name="title"
              required
              minLength={3}
              maxLength={150}
              defaultValue={task?.title || ""}
            />
          </label>
          <label>
            Task note / agreement terms
            <textarea
              name="note"
              required
              minLength={3}
              maxLength={2000}
              defaultValue={task?.note || ""}
            />
          </label>
          {kind === "DISPUTE" && (
            <p className="notice">
              An active dispute holds this invoice's confirmed patient balance out of statement
              requests.
            </p>
          )}
          {kind === "PAYMENT_ARRANGEMENT" && (
            <p className="notice">
              Statements request at most this installment on or after the next action date. The
              remaining balance is deferred. Staff must update the next date and amount; no
              recurring charge or automatic payment occurs.
            </p>
          )}
          <button className="button secondary">
            {task ? "Save task changes" : "Create follow-up task"}
          </button>
        </fieldset>
      </form>
    </details>
  );
}
function ContactForm({
  task,
  w,
  run,
  pending,
}: {
  task: TaskView;
  w: Workspace;
  run: Run;
  pending: boolean;
}) {
  const [dirty, setDirty] = useState(false);
  useUnsavedPatientChanges(dirty);
  return (
    <details className="card padded">
      <summary>Record contact · {task.title}</summary>
      <p>
        Records an attempt that already occurred outside this application. This form sends no
        message.
      </p>
      <form
        className="billing-form"
        onChange={() => setDirty(true)}
        onSubmit={async (e) => {
          e.preventDefault();
          const f = e.currentTarget,
            v = new FormData(f),
            r = await run("CONTACT", {
              taskId: task.id,
              version: task.version,
              method: v.get("method"),
              outcome: v.get("outcome"),
              occurredOn: v.get("occurredOn"),
              note: v.get("note"),
              occurred: true,
            });
          if (r) {
            f.reset();
            setDirty(false);
          }
        }}
      >
        <fieldset disabled={pending}>
          <div className="billing-fields">
            <label>
              Contact method
              <select name="method" aria-label={`Contact method ${task.id}`}>
                {["PHONE", "EMAIL", "SMS", "IN_PERSON", "OTHER"].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label>
              Contact outcome
              <select name="outcome" aria-label={`Contact outcome ${task.id}`}>
                {[
                  "NO_ANSWER",
                  "LEFT_MESSAGE",
                  "SPOKE",
                  "PATIENT_DISPUTED",
                  "PROMISE_TO_PAY",
                  "OTHER",
                ].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label>
              Contact date
              <input name="occurredOn" type="date" required max={w.today} defaultValue={w.today} />
            </label>
          </div>
          <label>
            Contact note
            <textarea name="note" minLength={3} maxLength={2000} required />
          </label>
          <label className="billing-check">
            <input type="checkbox" required />I confirm this contact attempt already occurred
          </label>
          <button className="button secondary">Record contact attempt</button>
        </fieldset>
      </form>
    </details>
  );
}
function Preferences({ w, run, pending }: { w: Workspace; run: Run; pending: boolean }) {
  const [dirty, setDirty] = useState(false),
    [version, setVersion] = useState(w.preferences.version);
  useUnsavedPatientChanges(dirty);
  const [demographicsVersion, setDemographicsVersion] = useState(w.patient.demographicsVersion);
  useEffect(() => {
    if (!dirty) {
      setVersion(w.preferences.version);
      setDemographicsVersion(w.patient.demographicsVersion);
    }
  }, [w.preferences.version, w.patient.demographicsVersion, dirty]);
  return (
    <section className="card padded">
      <h2>Billing notification preferences</h2>
      <p>
        Current email: {w.patient.email || "Not recorded"} · Phone:{" "}
        {w.patient.phone || "Not recorded"}
      </p>
      <p>
        Consent is specific to billing notifications and the verified contact/identity version.
        Changing patient contact details requires verification again.
      </p>
      <Link href={`/patients/${w.patient.id}`}>Update patient contact details</Link>
      <form
        className="billing-form"
        onChange={() => setDirty(true)}
        onSubmit={async (e) => {
          e.preventDefault();
          const v = new FormData(e.currentTarget),
            r = await run("PREFERENCES", {
              version,
              demographicsVersion,
              emailConsent: v.get("emailConsent"),
              smsConsent: v.get("smsConsent"),
              reference: v.get("reference"),
              recipientsVerified: v.get("verified") === "on",
            });
          if (r) {
            setDirty(false);
            setVersion(r.workspace.preferences.version);
          }
        }}
      >
        <fieldset disabled={pending}>
          <div className="billing-fields">
            <label>
              Email billing consent
              <select
                aria-label="Email billing consent"
                name="emailConsent"
                defaultValue={w.preferences.data?.email.status || "UNKNOWN"}
              >
                {consentStatuses.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label>
              SMS billing consent
              <select
                aria-label="SMS billing consent"
                name="smsConsent"
                defaultValue={w.preferences.data?.sms.status || "UNKNOWN"}
              >
                {consentStatuses.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
          </div>
          <label>
            Consent source / revocation reference
            <textarea
              aria-label="Consent source / revocation reference"
              name="reference"
              required
              minLength={3}
              maxLength={1000}
              defaultValue={w.preferences.data?.reference || ""}
            />
          </label>
          <label className="billing-check">
            <input type="checkbox" name="verified" />I verified the current recipient and documented
            billing notification consent
          </label>
          <button className="button secondary">Save billing preferences</button>
        </fieldset>
      </form>
      <p className="muted">
        Email/text delivery is a local simulator. No actual message is sent, and no consent is
        inferred from scheduling preferences.
      </p>
    </section>
  );
}
function StatementForm({ w, run, pending }: { w: Workspace; run: Run; pending: boolean }) {
  const [dirty, setDirty] = useState(false);
  useUnsavedPatientChanges(dirty);
  const [reviewed, setReviewed] = useState(false);
  useEffect(() => setReviewed(false), [w.sourceFingerprint]);
  return (
    <section className="card padded">
      <h2>Review statement request</h2>
      <div className="billing-metrics">
        <div>
          <span>Additional payment requested</span>
          <strong>{money(w.summary.requestedMinor)}</strong>
        </div>
        <div>
          <span>Credit offsets this request</span>
          <strong>{money(w.summary.creditOffsetMinor)}</strong>
        </div>
        <div>
          <span>Held / deferred</span>
          <strong>{money(w.summary.heldMinor + w.summary.deferredMinor)}</strong>
        </div>
      </div>
      <p>
        Insurance pending is excluded. Available credit reduces the additional request without
        automatically allocating it. The PDF preserves this account snapshot.
      </p>
      <form
        className="billing-form"
        onChange={() => setDirty(true)}
        onSubmit={async (e) => {
          e.preventDefault();
          const f = e.currentTarget,
            v = new FormData(f),
            r = await run("STATEMENT", {
              accountVersion: w.account.patient.billingVersion,
              collectionsVersion: w.patient.collectionsVersion,
              sourceFingerprint: w.sourceFingerprint,
              note: v.get("note"),
              reviewed: true,
            });
          if (r) {
            f.reset();
            setDirty(false);
            setReviewed(false);
          }
        }}
      >
        <fieldset disabled={pending}>
          <label>
            Patient-facing statement note
            <textarea name="note" maxLength={1000} />
          </label>
          <label className="billing-check">
            <input
              type="checkbox"
              required
              checked={reviewed}
              onChange={(e) => setReviewed(e.target.checked)}
            />
            I reviewed balances, available credit, disputes, arrangements, and the additional
            payment requested
          </label>
          <button className="button primary">Issue statement PDF</button>
        </fieldset>
      </form>
    </section>
  );
}
export function CheckoutWorkspace({ initial }: { initial: Workspace }) {
  const [w, setW] = useState(initial),
    [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [createdStatement, setCreatedStatement] = useState<string | null>(null);
  const keys = useRef(new Map<string, string>());
  const run: Run = async (operation, input) => {
    setPending(true);
    setError("");
    setMessage("");
    const payload = { patientId: w.patient.id, ...input },
      fp = JSON.stringify({ operation, payload });
    if (!keys.current.has(fp)) keys.current.set(fp, crypto.randomUUID());
    try {
      const r = await collectionsAction(operation, {
        ...payload,
        operationKey: keys.current.get(fp),
      });
      if (!r.ok) {
        setError(r.error);
        return null;
      }
      setW(r.workspace);
      setMessage(
        operation === "STATEMENT"
          ? "Statement issued. The original PDF is preserved."
          : operation === "CONTACT"
            ? "Contact attempt recorded; no message was sent."
            : operation === "PREFERENCES"
              ? "Billing preferences saved."
              : "Follow-up task saved.",
      );
      setCreatedStatement(operation === "STATEMENT" ? r.id! : null);
      if (operation === "STATEMENT") keys.current.delete(fp);
      return { id: r.id, workspace: r.workspace };
    } catch {
      setError(
        "Connection unavailable. Your entries remain here. Retry unchanged details when connected.",
      );
      return null;
    } finally {
      setPending(false);
    }
  };
  async function refreshAfterPayment() {
    try {
      const r = await collectionsAction("REFRESH", { patientId: w.patient.id });
      if (r.ok) setW(r.workspace);
      else
        setError(
          `The payment operation completed. Refresh checkout totals before preparing a statement: ${r.error}`,
        );
    } catch {
      setError("The payment operation completed. Reload checkout to refresh statement totals.");
    }
  }
  return (
    <div className="billing-stack collections-workspace">
      <PageHeading
        eyebrow={w.patient.mrn}
        title={`${w.patient.firstName} ${w.patient.lastName} · Checkout`}
        description={`Account as of ${w.today}`}
        action={
          <Link className="button secondary" href={`/patients/${w.patient.id}/billing`}>
            Full patient ledger
          </Link>
        }
      />
      <div className="billing-actions">
        <Link href="/collections">← Balances & follow-up</Link>
        <Link href={`/patients/${w.patient.id}`}>Patient details</Link>
        <Link href={`/patients/${w.patient.id}/portal`}>Portal access & questions</Link>
      </div>
      {error && (
        <p className="error claim-error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="notice" role="status">
          {message}{" "}
          {createdStatement && (
            <Link href={`/statements/${createdStatement}`}>Open issued statement</Link>
          )}
        </p>
      )}
      <ChartTabs
        label="Account workspace"
        sections={[
          {
            id: "checkout",
            label: "Checkout",
            content: (
              <div className="billing-stack">
                <section className="card padded">
                  <h2>Payment guidance</h2>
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
                      <span>Unallocated credit</span>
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
                    Apply available credit before asking for additional payment. Holds and
                    arrangements change statement requests; they do not rewrite the ledger. Record
                    only money already received.
                  </p>
                </section>
                <LedgerPanel
                  initial={w.account}
                  adjust={false}
                  mode="checkout"
                  onAccountChange={() => void refreshAfterPayment()}
                />
                <section className="card padded">
                  <h2>Responsibility age</h2>
                  <p>
                    Measured from ledger posting, with invoice-level payments and credits applied
                    oldest first. This is not a contractual past-due calculation.
                  </p>
                  <div className="billing-table">
                    <table>
                      <thead>
                        <tr>
                          <th>Age</th>
                          <th>Patient responsibility</th>
                          <th>Insurance pending</th>
                        </tr>
                      </thead>
                      <tbody>
                        {agingLabels.map((label, i) => (
                          <tr key={label}>
                            <th>{label}</th>
                            <td>{money(w.summary.patientAging[i])}</td>
                            <td>{money(w.summary.insuranceAging[i])}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>
            ),
          },
          {
            id: "statements",
            label: "Statements",
            count: w.statements.length,
            content: (
              <div className="billing-stack">
                <StatementForm w={w} run={run} pending={pending} />
                <section className="card padded">
                  <h2>Issued statements · latest 50</h2>
                  {!w.statements.length && <p>No statements yet.</p>}
                  {w.statements.map((s) => (
                    <div className="billing-row" key={s.id}>
                      <div>
                        <Link href={`/statements/${s.id}`}>
                          <strong>{s.number}</strong>
                        </Link>
                        <p>
                          {new Date(s.createdAt).toLocaleString()} · {s.actorName} · Requested{" "}
                          {money(s.requestedMinor)}
                        </p>
                      </div>
                      <Badge status={s.status} />
                      <a href={`/api/statements/${s.id}/pdf`} target="_blank" rel="noreferrer">
                        Original PDF
                      </a>
                    </div>
                  ))}
                </section>
              </div>
            ),
          },
          {
            id: "followup",
            label: "Follow-up",
            count: w.tasks.filter(activeTask).length,
            content: (
              <div className="billing-stack">
                <TaskEditor w={w} run={run} pending={pending} />
                {w.tasks.map((t) => (
                  <div key={t.id} className="billing-stack">
                    <TaskEditor task={t} w={w} run={run} pending={pending} />
                    {activeTask(t) && <ContactForm task={t} w={w} run={run} pending={pending} />}
                  </div>
                ))}
                <details className="card padded">
                  <summary>Follow-up & preference history · latest 100 events</summary>
                  {w.events.map((e) => (
                    <article key={e.id} className="claim-event">
                      <p>
                        <strong>{e.kind.replaceAll("_", " ").toLowerCase()}</strong> · {e.actorName}{" "}
                        · {new Date(e.createdAt).toLocaleString()}
                      </p>
                      <details>
                        <summary>Preserved event details</summary>
                        <pre>{JSON.stringify(e.data, null, 2)}</pre>
                      </details>
                    </article>
                  ))}
                </details>
              </div>
            ),
          },
          {
            id: "preferences",
            label: "Contact preferences",
            content: <Preferences w={w} run={run} pending={pending} />,
          },
        ]}
      />
    </div>
  );
}
