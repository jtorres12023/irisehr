"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { claimAction } from "@/app/claim-actions";
import {
  adapterId,
  scenarios,
  scenarioLabels,
  type ClaimWorkspace,
  type ClaimData,
} from "@/lib/claims/contract";
import { money } from "@/lib/billing/contract";
import { PageHeading, Badge } from "./ui";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
export function ClaimStarter({ invoiceId }: { invoiceId: string }) {
  const router = useRouter(),
    [pending, setPending] = useState(false),
    [error, setError] = useState("");
  return (
    <div>
      <button
        className="button secondary"
        disabled={pending}
        onClick={async () => {
          setPending(true);
          setError("");
          try {
            const r = await claimAction("CREATE", { invoiceId });
            if (!r.ok) setError(r.error);
            else router.push(`/claims/${r.id}`);
          } catch {
            setError("Connection unavailable. Retry to open this claim.");
          } finally {
            setPending(false);
          }
        }}
      >
        {pending ? "Opening…" : "Prepare / view claim"}
      </button>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
type Address = ClaimData["patientAddress"];
function AddressFields({
  label,
  value,
  onChange,
}: {
  label: string;
  value: Address;
  onChange: (a: Address) => void;
}) {
  return (
    <fieldset className="claim-address">
      <legend>{label} · US address</legend>
      <div className="billing-fields">
        <label className="billing-wide">
          Street address
          <input
            aria-label={`${label} street address`}
            value={value.line1}
            maxLength={120}
            onChange={(e) => onChange({ ...value, line1: e.target.value })}
          />
        </label>
        <label>
          City
          <input
            aria-label={`${label} city`}
            value={value.city}
            maxLength={80}
            onChange={(e) => onChange({ ...value, city: e.target.value })}
          />
        </label>
        <label>
          State
          <input
            aria-label={`${label} state`}
            value={value.state}
            maxLength={2}
            onChange={(e) => onChange({ ...value, state: e.target.value.toUpperCase() })}
          />
        </label>
        <label>
          ZIP code
          <input
            aria-label={`${label} ZIP code`}
            value={value.postalCode}
            maxLength={10}
            onChange={(e) => onChange({ ...value, postalCode: e.target.value })}
          />
        </label>
      </div>
    </fieldset>
  );
}
export function ClaimEditor({ initial, admin }: { initial: ClaimWorkspace; admin: boolean }) {
  const [w, setW] = useState(initial),
    [data, setData] = useState(initial.claim.data),
    [diagnoses, setDiagnoses] = useState(initial.claim.data.diagnoses.join("\n")),
    [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [reviewed, setReviewed] = useState(false),
    [sandbox, setSandbox] = useState(false),
    [scenario, setScenario] = useState<(typeof scenarios)[number]>("ACCEPTED"),
    [closeDirty, setCloseDirty] = useState(false);
  const keys = useRef(new Map<string, string>()),
    c = w.claim,
    editable = ["DRAFT", "REVIEWED", "REJECTED"].includes(c.status),
    draft = {
      ...data,
      diagnoses: diagnoses
        .split(/[,\n]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    },
    dirty = editable && JSON.stringify(draft) !== JSON.stringify(c.data);
  useUnsavedPatientChanges(dirty || closeDirty);
  async function run(operation: string, extra: Record<string, unknown> = {}) {
    setPending(true);
    setError("");
    setMessage("");
    let input: Record<string, unknown> =
      operation === "PROCESS" ? extra : { claimId: c.id, version: c.version, ...extra };
    if (operation === "QUEUE") {
      const fingerprint = JSON.stringify(input);
      if (!keys.current.has(fingerprint)) keys.current.set(fingerprint, crypto.randomUUID());
      input = { ...input, idempotencyKey: keys.current.get(fingerprint) };
    }
    try {
      const r = await claimAction(operation, input);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setW(r.workspace);
      setData(r.workspace.claim.data);
      setDiagnoses(r.workspace.claim.data.diagnoses.join("\n"));
      setReviewed(false);
      setSandbox(false);
      setCloseDirty(false);
      setMessage(
        operation === "SAVE"
          ? "Claim draft saved. Review the validation checklist below."
          : operation === "REVIEW"
            ? "Review recorded. The saved claim can now be queued for simulation."
            : operation === "QUEUE"
              ? "Claim queued for the local simulator. No external transmission occurred."
              : operation === "CLOSE"
                ? "Local simulation closed. History is retained; no external cancellation was sent."
                : `Simulation status: ${r.workspace.claim.status.toLowerCase()}. Review the submission history below.`,
      );
    } catch {
      setError(
        "Connection unavailable. Your entries remain here. Retry unchanged details when connected.",
      );
    } finally {
      setPending(false);
    }
  }
  const policy =
      !editable && c.reviewedSnapshot
        ? c.reviewedSnapshot.policy
        : w.policies.find((p) => p.id === data.policyId),
    services = w.invoice.data.lines.filter((l) => l.responsibility === "INSURANCE_PENDING"),
    total = services.reduce((n, l) => n + l.amountMinor, 0);
  function lineUpdate(index: number, change: Partial<ClaimData["lines"][number]>) {
    setData((d) => ({
      ...d,
      lines: d.lines.map((l, i) => (i === index ? { ...l, ...change } : l)),
    }));
    setReviewed(false);
  }
  return (
    <div className="billing-stack claim-workspace">
      <PageHeading
        eyebrow={`${w.patient.mrn} · CLAIM SANDBOX`}
        title={`Claim · ${w.invoice.number}`}
        description={`${w.patient.firstName} ${w.patient.lastName} · DOB ${w.patient.dateOfBirth}`}
        action={
          <Link className="button secondary" href={`/patients/${w.patient.id}/billing`}>
            Patient account
          </Link>
        }
      />
      <div className="billing-actions">
        <Link href="/claims">← Claims queue</Link>
        <Link href={`/billing/invoices/${c.invoiceId}`}>Source invoice</Link>
        <Badge status={c.status} />
        <strong>Insurance-pending services {money(total)}</strong>
      </div>
      <p className="notice">
        Local simulation only. These checks validate required fields and references; coding rules,
        NPI registration, payer enrollment, and claim-format compliance require separate validation.
        No claim is sent externally and no ledger payment is posted.
      </p>
      {error && (
        <p role="alert" className="error claim-error">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="notice">
          {message}
        </p>
      )}
      {w.invoice.data.source && (
        <details className="card padded">
          <summary>Signed visit coding references</summary>
          <p>Diagnosis text: {w.invoice.data.source.diagnosisText || "Not recorded"}</p>
          <p>Procedure text: {w.invoice.data.source.procedureText || "Not recorded"}</p>
          <p>Verify codes explicitly; clinical text is not parsed into a claim automatically.</p>
        </details>
      )}
      <details className="claim-details" open={editable} key={editable ? "editing" : "locked"}>
        <summary className="card padded">
          Claim details & services
          {!editable ? (c.reviewedSnapshot ? " · reviewed snapshot" : " · saved draft") : ""}
        </summary>
        <form
          className="billing-form billing-stack"
          onSubmit={(e) => {
            e.preventDefault();
            void run("SAVE", { data: draft });
          }}
        >
          <fieldset disabled={pending || !editable} className="billing-stack">
            <section className="card padded">
              <h2>Patient & coverage</h2>
              <p>
                {editable
                  ? "Patient identity and subscriber details come from the current patient and insurance records. Update those records before review if they are incorrect."
                  : "These details reflect the reviewed claim. Preserved submission snapshots and responses are available below."}
              </p>
              <div className="billing-actions">
                <Link href={`/patients/${w.patient.id}`}>Patient details</Link>
                <Link href={`/patients/${w.patient.id}/insurance`}>Insurance details</Link>
              </div>
              {editable ? (
                <>
                  <label>
                    Coverage
                    <select
                      aria-label="Coverage"
                      value={data.policyId}
                      onChange={(e) => setData({ ...data, policyId: e.target.value })}
                    >
                      <option value="">Choose primary coverage</option>
                      {w.policies.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.data.payerName} · {p.data.kind.toLowerCase()} · priority{" "}
                          {p.data.priority}
                          {p.data.recordStatus !== "CURRENT" ? " · archived" : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              ) : (
                <p>
                  <strong>Reviewed coverage</strong> · {policy?.data.payerName || "Not selected"}
                </p>
              )}
              {policy && (
                <p>
                  {policy.data.planName || "Plan name missing"} · Member{" "}
                  {policy.data.memberId || "missing"} · Payer routing ID{" "}
                  {policy.data.payerId || "missing"} · Subscriber{" "}
                  {policy.data.relationship === "SELF"
                    ? `${(!editable && c.reviewedSnapshot ? c.reviewedSnapshot.patient : w.patient).firstName} ${(!editable && c.reviewedSnapshot ? c.reviewedSnapshot.patient : w.patient).lastName}`
                    : `${policy.data.subscriberFirstName} ${policy.data.subscriberLastName}`}{" "}
                  ({policy.data.relationship.toLowerCase()})
                </p>
              )}
              <AddressFields
                label="Patient"
                value={data.patientAddress}
                onChange={(patientAddress) => setData({ ...data, patientAddress })}
              />
              {policy && policy.data.relationship !== "SELF" && (
                <AddressFields
                  label="Subscriber"
                  value={data.subscriberAddress}
                  onChange={(subscriberAddress) => setData({ ...data, subscriberAddress })}
                />
              )}
            </section>
            <section className="card padded">
              <h2>Providers & service facility</h2>
              <div className="billing-fields">
                <label>
                  Billing provider name
                  <input
                    value={data.billingProvider.name}
                    maxLength={150}
                    onChange={(e) =>
                      setData({
                        ...data,
                        billingProvider: { ...data.billingProvider, name: e.target.value },
                      })
                    }
                  />
                </label>
                <label>
                  Billing provider NPI
                  <input
                    inputMode="numeric"
                    maxLength={10}
                    value={data.billingProvider.npi}
                    onChange={(e) =>
                      setData({
                        ...data,
                        billingProvider: { ...data.billingProvider, npi: e.target.value },
                      })
                    }
                  />
                </label>
                <label>
                  Billing provider tax ID
                  <input
                    inputMode="numeric"
                    maxLength={9}
                    value={data.billingProvider.taxId}
                    onChange={(e) =>
                      setData({
                        ...data,
                        billingProvider: { ...data.billingProvider, taxId: e.target.value },
                      })
                    }
                  />
                </label>
              </div>
              <AddressFields
                label="Billing provider"
                value={data.billingProvider.address}
                onChange={(address) =>
                  setData({ ...data, billingProvider: { ...data.billingProvider, address } })
                }
              />
              {data.providers.map((p, index) => (
                <label key={p.providerId}>
                  Rendering NPI ·{" "}
                  {w.providers.find((v) => v.id === p.providerId)?.name || "Invoice provider"}
                  <input
                    aria-label={`Rendering NPI ${index + 1}`}
                    inputMode="numeric"
                    maxLength={10}
                    value={p.npi}
                    onChange={(e) =>
                      setData({
                        ...data,
                        providers: data.providers.map((v, i) =>
                          i === index ? { ...v, npi: e.target.value } : v,
                        ),
                      })
                    }
                  />
                </label>
              ))}
              <label>
                Service facility name
                <input
                  value={data.facility.name}
                  maxLength={150}
                  onChange={(e) =>
                    setData({ ...data, facility: { ...data.facility, name: e.target.value } })
                  }
                />
              </label>
              <button
                type="button"
                className="button secondary small"
                onClick={() =>
                  setData({
                    ...data,
                    facility: { ...data.facility, address: { ...data.billingProvider.address } },
                  })
                }
              >
                Copy billing address to facility
              </button>
              <AddressFields
                label="Facility"
                value={data.facility.address}
                onChange={(address) =>
                  setData({ ...data, facility: { ...data.facility, address } })
                }
              />
            </section>
            <section className="card padded">
              <h2>Diagnoses & services</h2>
              <label>
                Diagnosis code references
                <textarea
                  value={diagnoses}
                  onChange={(e) => setDiagnoses(e.target.value)}
                  placeholder="One code per line, up to 12. Code dictionaries are not validated."
                  maxLength={200}
                />
              </label>
              {data.lines.map((l, index) => {
                const service = services.find((s) => s.id === l.invoiceLineId);
                return (
                  <div className="billing-charge" key={l.invoiceLineId}>
                    <h3>
                      Service {index + 1} · {service?.description}
                    </h3>
                    <p>
                      {service?.serviceDate} · {service?.providerName} · {service?.units} units ·{" "}
                      {money(service?.amountMinor || 0)}
                    </p>
                    <div className="billing-fields">
                      <label>
                        Procedure code reference
                        <input
                          aria-label={`Service ${index + 1} procedure code`}
                          value={l.procedureCode}
                          maxLength={30}
                          onChange={(e) => lineUpdate(index, { procedureCode: e.target.value })}
                        />
                      </label>
                      <label>
                        Modifiers
                        <input
                          aria-label={`Service ${index + 1} modifiers`}
                          value={l.modifiers}
                          maxLength={40}
                          onChange={(e) => lineUpdate(index, { modifiers: e.target.value })}
                        />
                      </label>
                      <label>
                        Place of service
                        <input
                          aria-label={`Service ${index + 1} place of service`}
                          inputMode="numeric"
                          maxLength={2}
                          value={l.placeOfService}
                          onChange={(e) => lineUpdate(index, { placeOfService: e.target.value })}
                        />
                      </label>
                    </div>
                    <fieldset>
                      <legend>Diagnosis pointers for service {index + 1}</legend>
                      {draft.diagnoses.length ? (
                        draft.diagnoses.map((d, n) => (
                          <label className="billing-check" key={n}>
                            <input
                              type="checkbox"
                              aria-label={`Service ${index + 1} diagnosis ${n + 1}`}
                              checked={l.diagnosisPointers.includes(n + 1)}
                              onChange={(e) =>
                                lineUpdate(index, {
                                  diagnosisPointers: e.target.checked
                                    ? [...l.diagnosisPointers, n + 1]
                                    : l.diagnosisPointers.filter((p) => p !== n + 1),
                                })
                              }
                            />
                            D{n + 1} · {d}
                          </label>
                        ))
                      ) : (
                        <p>Add diagnosis references above, then select pointers.</p>
                      )}
                    </fieldset>
                  </div>
                );
              })}
              <label>
                Authorization reference (if applicable)
                <input
                  maxLength={120}
                  value={data.authorizationReference}
                  onChange={(e) => setData({ ...data, authorizationReference: e.target.value })}
                />
              </label>
              <label>
                Claim notes
                <textarea
                  maxLength={2000}
                  value={data.notes}
                  onChange={(e) => setData({ ...data, notes: e.target.value })}
                />
              </label>
              {c.submissions.length > 0 && (
                <label>
                  Correction reason
                  <textarea
                    maxLength={1000}
                    value={data.correctionReason}
                    onChange={(e) => setData({ ...data, correctionReason: e.target.value })}
                  />
                </label>
              )}
              <button className="button primary">{pending ? "Saving…" : "Save claim draft"}</button>
              {dirty && <span className="muted"> Unsaved changes</span>}
            </section>
          </fieldset>
        </form>
      </details>
      {editable && (
        <section className="card padded">
          <h2>Validate & review saved claim</h2>
          {dirty && <p className="notice">Save your changes to refresh validation.</p>}
          {w.issues.length ? (
            <details open>
              <summary>{w.issues.length} items to resolve in the saved draft</summary>
              <ul>
                {w.issues.map((issue, i) => (
                  <li key={i}>{issue}</li>
                ))}
              </ul>
            </details>
          ) : (
            <p>
              Required local fields and references are complete. Verify the underlying coding,
              payer, and enrollment requirements separately.
            </p>
          )}
          <fieldset disabled={pending || dirty || !!w.issues.length}>
            <label className="billing-check">
              <input
                type="checkbox"
                checked={reviewed}
                onChange={(e) => setReviewed(e.target.checked)}
              />
              I reviewed patient and subscriber identity, coverage, provider identifiers, service
              codes, amounts, and diagnosis pointers.
            </label>
            <button
              className="button secondary"
              disabled={!reviewed}
              onClick={() =>
                void run("REVIEW", {
                  demographicsVersion: w.patient.demographicsVersion,
                  insuranceVersion: w.patient.insuranceVersion,
                  invoiceVersion: w.invoice.version,
                  reviewed: true,
                })
              }
            >
              Mark claim reviewed
            </button>
          </fieldset>
          {c.status === "REVIEWED" && (
            <fieldset disabled={pending || dirty}>
              <p>
                Reviewed by {c.reviewedSnapshot?.reviewedBy} · {c.reviewedSnapshot?.reviewedAt}
              </p>
              <label>
                Simulation outcome
                <select
                  aria-label="Simulation outcome"
                  value={scenario}
                  onChange={(e) => setScenario(e.target.value as typeof scenario)}
                >
                  {scenarios.map((s) => (
                    <option key={s} value={s}>
                      {scenarioLabels[s]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="billing-check">
                <input
                  type="checkbox"
                  checked={sandbox}
                  onChange={(e) => setSandbox(e.target.checked)}
                />
                Queue this reviewed claim for the local simulator only
              </label>
              <button
                className="button primary"
                disabled={!sandbox}
                onClick={() => void run("QUEUE", { adapterId, scenario, sandboxConfirmed: true })}
              >
                Queue simulated claim
              </button>
            </fieldset>
          )}
        </section>
      )}
      <section className="card padded">
        <h2>Submissions & acknowledgments</h2>
        {!c.submissions.length && <p>No submissions yet.</p>}
        {c.submissions.map((s) => (
          <article className="claim-submission" key={s.id}>
            <div className="billing-row">
              <div>
                <strong>Submission {s.sequence} · SANDBOX</strong>
                <p>
                  {s.actorName} · {new Date(s.createdAt).toLocaleString()}
                </p>
                <p>{scenarioLabels[s.scenario as (typeof scenarios)[number]]}</p>
                {s.previousSubmissionId && (
                  <p>
                    Follows submission{" "}
                    {c.submissions.find((p) => p.id === s.previousSubmissionId)?.sequence} ·
                    retained correction history
                  </p>
                )}
              </div>
              <Badge status={s.status} />
            </div>
            {c.status === "ACCEPTED" && s.sequence === c.submissions[0].sequence && (
              <Link className="button secondary" href={`/remittances/new?submission=${s.id}`}>
                Simulate remittance
              </Link>
            )}
            <a href={`/api/claims/submissions/${s.id}`}>
              Download preserved simulation source (JSON)
            </a>
            {s.status === "QUEUED" && (
              <button
                className="button primary"
                disabled={pending}
                onClick={() => void run("PROCESS", { submissionId: s.id, reconcile: false })}
              >
                Run queued simulation
              </button>
            )}
            {["UNKNOWN", "RUNNING"].includes(s.status) && (
              <>
                <p className="notice">
                  Receipt is uncertain or processing is still active. Check this submission’s status
                  before resubmitting. Abandoned processing can be reconciled after five minutes.
                </p>
                <button
                  className="button secondary"
                  disabled={pending}
                  onClick={() => void run("PROCESS", { submissionId: s.id, reconcile: true })}
                >
                  Check transmission status
                </button>
              </>
            )}
            {s.responses.map((r) => (
              <div key={r.id} className="claim-response">
                <strong>
                  {r.kind === "LOOKUP" ? "Status reconciliation" : "Transmission response"} ·{" "}
                  {r.outcome.toLowerCase()}
                </strong>
                <p>{r.message}</p>
                <p className="muted">
                  {r.actorName} · {new Date(r.createdAt).toLocaleString()}
                </p>
                {r.normalized?.events.map((e, i) => (
                  <div key={i}>
                    <strong>
                      {e.level.toLowerCase()} · {e.status.toLowerCase()}
                    </strong>
                    <p>
                      {e.code}: {e.message}
                    </p>
                    <small>Reference: {e.reference}</small>
                  </div>
                ))}
              </div>
            ))}
          </article>
        ))}
      </section>
      {admin && c.status !== "CLOSED" && (
        <details className="card padded">
          <summary>Close local simulation</summary>
          <p>
            Preserves this claim and its history, cancels queued local work, and releases invoice
            correction restrictions. No cancellation is sent to any external service. An accepted
            claim cannot be resubmitted; prepare a replacement invoice when needed.
          </p>
          <form
            className="billing-form"
            onChange={() => setCloseDirty(true)}
            onSubmit={(e) => {
              e.preventDefault();
              void run("CLOSE", {
                reason: new FormData(e.currentTarget).get("reason"),
                confirmed: true,
              });
            }}
          >
            <fieldset disabled={pending || dirty}>
              <label>
                Reason for closing
                <textarea name="reason" required minLength={3} maxLength={1000} />
              </label>
              <label className="billing-check">
                <input type="checkbox" required />I confirm this closes a local simulation only
              </label>
              <button className="button secondary">Close claim simulation</button>
            </fieldset>
          </form>
        </details>
      )}
      <details className="card padded">
        <summary>Claim change history</summary>
        {c.events.map((e) => (
          <div key={e.id} className="claim-event">
            <p>
              <strong>{e.kind.toLowerCase().replaceAll("_", " ")}</strong> · {e.actorName} ·{" "}
              {new Date(e.createdAt).toLocaleString()}
            </p>
            <details>
              <summary>Preserved event details</summary>
              <pre>{JSON.stringify(e.data, null, 2)}</pre>
            </details>
          </div>
        ))}
      </details>
    </div>
  );
}
