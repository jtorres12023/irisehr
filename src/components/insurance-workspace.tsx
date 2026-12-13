"use client";
import { EligibilityPanel } from "./eligibility-panel";
import { useEffect, useRef, useState } from "react";
import { formatInTimeZone } from "date-fns-tz";
import { insuranceAction } from "@/app/insurance-actions";
import {
  insuranceRevisionChanges,
  activeEvidence,
  blankPolicy,
  benefitCategories,
  benefitLabels,
  defaultRequirements,
  insuranceReadiness,
  type InsuranceData,
  type PolicyView,
  type EvidenceView,
} from "@/lib/insurance/contract";
import { Field } from "./forms";
import { UploadForm } from "./upload-form";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
type Mode = "POLICY" | "VERIFICATION" | "AUTHORIZATION" | "STATUS" | "REQUIREMENTS" | "VOID";
const modeTitles: Record<Mode, string> = {
  POLICY: "Coverage details",
  VERIFICATION: "Record benefit verification",
  AUTHORIZATION: "Record authorization",
  STATUS: "Insurance choice",
  REQUIREMENTS: "Appointment insurance needs",
  VOID: "Void insurance record",
};
export function InsuranceWorkspace({
  initial,
  canEdit,
  timezone,
  today,
}: {
  initial: InsuranceData;
  canEdit: boolean;
  timezone: string;
  today: string;
}) {
  const [data, setData] = useState(initial),
    [mode, setMode] = useState<Mode | null>(null),
    [policy, setPolicy] = useState<PolicyView | null>(null),
    [voidRecord, setVoidRecord] = useState<EvidenceView | null>(null),
    [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [dirty, setDirty] = useState(false),
    [authStatus, setAuthStatus] = useState("PENDING");
  const dialog = useRef<HTMLDialogElement>(null),
    opener = useRef<HTMLElement | null>(null);
  useUnsavedPatientChanges(!!mode && dirty);
  useEffect(() => {
    if (!mode) setData(initial);
  }, [initial]);
  useEffect(() => {
    if (mode) dialog.current?.showModal();
  }, [mode]);
  const appointment = data.appointment,
    serviceDate = appointment
      ? formatInTimeZone(new Date(appointment.startsAt), timezone, "yyyy-MM-dd")
      : today;
  const requirements = appointment?.requirements || defaultRequirements;
  const readiness = appointment
    ? insuranceReadiness(
        data.patient,
        data.policies,
        data.evidence,
        serviceDate,
        requirements,
        appointment,
      )
    : null;
  function open(
    next: Mode,
    button: HTMLElement,
    p: PolicyView | null = null,
    e: EvidenceView | null = null,
  ) {
    setMode(next);
    setPolicy(p);
    setVoidRecord(e);
    setError("");
    setMessage("");
    setDirty(false);
    setAuthStatus("PENDING");
    opener.current = button;
  }
  function close(force = false) {
    if (pending) return;
    if (!force && dirty && !window.confirm("Discard these unsaved insurance entries?")) return;
    dialog.current?.close();
    setMode(null);
    setDirty(false);
    opener.current?.focus({ preventScroll: true });
  }
  async function save(form: HTMLFormElement) {
    if (!mode) return;
    const fd = new FormData(form),
      value = (key: string) => String(fd.get(key) || "");
    let operation = "",
      input: Record<string, unknown> = {
        patientId: data.patient.id,
        version: data.patient.insuranceVersion,
      };
    if (mode === "POLICY") {
      operation = "POLICY";
      input = {
        ...input,
        ...(policy ? { policyId: policy.id } : {}),
        policy: Object.fromEntries(
          Object.keys(blankPolicy).map((k) => [k, k === "priority" ? Number(value(k)) : value(k)]),
        ),
      };
    } else if (mode === "STATUS") {
      operation = "STATUS";
      input = { ...input, status: value("insuranceStatus"), note: value("note") };
    } else if (mode === "REQUIREMENTS") {
      operation = "REQUIREMENTS";
      input = {
        ...input,
        appointmentId: appointment?.id,
        requirements: {
          kind: value("coverageKind"),
          category: value("category"),
          authorizationRequired: fd.has("authorizationRequired"),
        },
      };
    } else {
      operation = "EVIDENCE";
      let payload: unknown;
      const source = {
        providerId: value("providerId"),
        locationId: value("locationId"),
        checkedOn: value("checkedOn"),
        method: value("method"),
        reference: value("reference"),
        notes: value("notes"),
      };
      if (mode === "VOID") payload = { kind: "VOID", reason: value("reason") };
      else if (mode === "VERIFICATION")
        payload = {
          ...source,
          kind: "VERIFICATION",
          serviceDate: value("serviceDate"),
          category: value("category"),
          status: value("status"),
          benefits: {
            copay: value("copay"),
            deductibleRemaining: value("deductibleRemaining"),
            allowance: value("allowance"),
            coinsurancePercent: value("coinsurancePercent"),
            currency: "USD",
            notes: value("benefitsNotes"),
          },
        };
      else
        payload = {
          ...source,
          kind: "AUTHORIZATION",
          number: value("number"),
          status: value("status"),
          validFrom: value("validFrom"),
          validThrough: value("validThrough"),
          categories: fd.getAll("categories").map(String),
        };
      input = {
        ...input,
        policyId: policy?.id,
        demographicsVersion: data.patient.demographicsVersion,
        payload,
        documentIds: fd.getAll("documentIds").map(String),
        ...(voidRecord?.id || value("supersedesId")
          ? { supersedesId: voidRecord?.id || value("supersedesId") }
          : {}),
      };
    }
    setPending(true);
    setError("");
    try {
      const response = await insuranceAction(operation, input, appointment?.id);
      if (!response.ok || !response.data) {
        setError(response.error || "Save failed. Your entries remain in this dialog.");
        return;
      }
      setData(response.data);
      setMessage("Insurance record saved.");
      setDirty(false);
      dialog.current?.close();
      setMode(null);
      opener.current?.focus({ preventScroll: true });
    } catch {
      setError(
        "Connection interrupted. Your entries remain here. Reload and review the history before retrying to avoid a duplicate record.",
      );
    } finally {
      setPending(false);
    }
  }
  const currentIds = new Set(activeEvidence(data.evidence).map((e) => e.id));
  const sourceFields = (
    <>
      <div className="form-grid">
        <Field label="Provider for this check">
          <select
            name="providerId"
            defaultValue={appointment?.providerId || data.providers[0]?.id}
            required
          >
            {data.providers.map((p) => (
              <option value={p.id} key={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Location for this check">
          <select
            name="locationId"
            defaultValue={appointment?.locationId || data.locations[0]?.id}
            required
          >
            {data.locations.map((l) => (
              <option value={l.id} key={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="form-grid">
        <Field label="External check date">
          <input name="checkedOn" type="date" defaultValue={today} max={today} required />
        </Field>
        <Field label="Verification source">
          <select name="method">
            <option value="PORTAL">Payer portal — manually recorded</option>
            <option value="PHONE">Phone — manually recorded</option>
            <option value="DOCUMENT">Clean document — manually reviewed</option>
          </select>
        </Field>
      </div>
      <Field
        label="Source reference"
        hint="Report reference, call reference, or document description."
      >
        <input name="reference" required maxLength={300} />
      </Field>
      <Field label="Source notes">
        <textarea name="notes" maxLength={3000} rows={2} />
      </Field>
    </>
  );
  const supporting = (
    <>
      <details className="insurance-supporting">
        <summary>Supporting documents</summary>
        <p className="muted-text">
          Only clean documents from this policy can support a check. A document-based verification
          needs a selected document.
        </p>
        {data.documents
          .filter((d) => d.insurancePolicyId === policy?.id && d.status === "CLEAN")
          .map((d) => (
            <label className="check" key={d.id}>
              <input type="checkbox" name="documentIds" value={d.id} />
              {d.name}
            </label>
          ))}
      </details>
      <Field label="Replaces an earlier record (optional)">
        <select name="supersedesId">
          <option value="">Add a new record</option>
          {data.evidence
            .filter((e) => e.policyId === policy?.id && currentIds.has(e.id) && e.kind === mode)
            .map((e) => (
              <option key={e.id} value={e.id}>
                {e.payload.kind === "AUTHORIZATION"
                  ? e.payload.number || "Pending authorization"
                  : e.payload.kind === "VERIFICATION"
                    ? `${e.payload.serviceDate} · ${benefitLabels[e.payload.category]}`
                    : ""}{" "}
                · {e.actorName} · record {e.workspaceVersion}
              </option>
            ))}
        </select>
      </Field>
    </>
  );
  return (
    <div className="insurance-workspace stack">
      <div className="insurance-heading">
        <div>
          <h2>Insurance & benefits</h2>
          <p className="muted-text">
            Coverage, manual verification, and simulated eligibility. No live payer is connected.
          </p>
        </div>
        {canEdit && (
          <div className="button-group">
            <button
              type="button"
              className="button secondary"
              onClick={(e) => open("STATUS", e.currentTarget)}
            >
              Insurance choice
            </button>
            <button
              type="button"
              className="button primary"
              onClick={(e) => open("POLICY", e.currentTarget)}
            >
              Add coverage
            </button>
          </div>
        )}
      </div>
      {message && (
        <p role="status" className="notice success">
          {message}
        </p>
      )}
      <div className="insurance-status-line">
        <strong>
          Insurance choice: {data.patient.insuranceStatus.toLowerCase().replaceAll("_", " ")}
        </strong>
        <span>Record version {data.patient.insuranceVersion}</span>
      </div>
      {["SELF_PAY", "NONE_REPORTED"].includes(data.patient.insuranceStatus) && (
        <p className="notice">
          The recorded patient choice takes precedence over preparation checks. Policies and history
          remain available. Use Insurance choice to resume preparing recorded coverage.
        </p>
      )}
      {data.patient.insurance && (
        <details className="insurance-legacy">
          <summary>Legacy insurance note</summary>
          <p className="preserve">{data.patient.insurance}</p>
          <small>This note is retained separately and does not establish verified coverage.</small>
        </details>
      )}
      {appointment && readiness && (
        <section
          className="card padded insurance-readiness"
          aria-label="Appointment insurance readiness"
        >
          <div className="insurance-heading">
            <div>
              <h3>
                {formatInTimeZone(
                  new Date(appointment.startsAt),
                  timezone,
                  "EEE, MMM d, yyyy · h:mm a",
                )}
              </h3>
              <p>{readiness.label}</p>
            </div>
            {canEdit && (
              <button
                type="button"
                className="button secondary"
                onClick={(e) => open("REQUIREMENTS", e.currentTarget)}
              >
                Set appointment needs
              </button>
            )}
          </div>
          <p className="muted-text">
            {requirements.kind.toLowerCase()} · {benefitLabels[requirements.category]} ·{" "}
            {requirements.authorizationRequired
              ? "Authorization required"
              : "Authorization not flagged as required"}
          </p>
          {!!readiness.tasks.length && (
            <ul>
              {readiness.tasks.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          )}
          <small>
            Preparation checks the first applicable policy by billing priority for this coverage
            type. Secondary coordination remains staff-reviewed. This is not a coverage or payment
            guarantee.
          </small>
        </section>
      )}
      {!data.policies.length && (
        <section className="card padded">
          <h3>No structured coverage recorded</h3>
          <p>
            Add medical or vision coverage, or record an explicit self-pay / no-insurance choice.
          </p>
        </section>
      )}
      <div className="insurance-policy-grid">
        {data.policies.map((p) => (
          <section
            className={`card padded insurance-policy ${p.data.recordStatus === "ARCHIVED" ? "archived" : ""}`}
            key={p.id}
            aria-label={`${p.data.payerName} ${p.data.kind.toLowerCase()} coverage`}
          >
            <div className="insurance-heading">
              <div>
                <span className="eyebrow">
                  {p.data.kind} ·{" "}
                  {p.data.priority === 1
                    ? "Primary"
                    : p.data.priority === 2
                      ? "Secondary"
                      : "Tertiary"}{" "}
                  · {p.data.recordStatus.toLowerCase()}
                </span>
                <h3>{p.data.payerName}</h3>
                <p>{p.data.planName || "Plan name missing"}</p>
              </div>
              {canEdit && (
                <button
                  type="button"
                  className="button secondary small"
                  onClick={(e) => open("POLICY", e.currentTarget, p)}
                >
                  Edit coverage
                </button>
              )}
            </div>
            <dl className="details-grid">
              <div>
                <dt>Member ID</dt>
                <dd>{p.data.memberId ? `••••${p.data.memberId.slice(-4)}` : "Missing"}</dd>
              </div>
              <div>
                <dt>Coverage dates</dt>
                <dd>
                  {p.data.effectiveFrom || "Start unknown"} –{" "}
                  {p.data.effectiveThrough || "End unknown"}
                </dd>
              </div>
              <div>
                <dt>Subscriber relationship</dt>
                <dd>{p.data.relationship.toLowerCase()}</dd>
              </div>
              <div>
                <dt>Policy version</dt>
                <dd>
                  {p.version} · updated {new Date(p.updatedAt).toLocaleString()}
                </dd>
              </div>
            </dl>
            <details>
              <summary>Policy details</summary>
              <dl className="details-grid">
                <div>
                  <dt>Full member ID</dt>
                  <dd>{p.data.memberId || "Unknown"}</dd>
                </div>
                <div>
                  <dt>Group</dt>
                  <dd>{p.data.groupNumber || "Unknown"}</dd>
                </div>
                <div>
                  <dt>Payer routing ID</dt>
                  <dd>{p.data.payerId || "Not recorded"}</dd>
                </div>
                <div>
                  <dt>Subscriber</dt>
                  <dd>
                    {p.data.relationship === "SELF"
                      ? `${data.patient.firstName} ${data.patient.lastName} · ${data.patient.dateOfBirth}`
                      : `${p.data.subscriberFirstName} ${p.data.subscriberLastName} · ${p.data.subscriberDob}`}
                  </dd>
                </div>
              </dl>
              <p className="preserve">{p.data.notes}</p>
            </details>
            {canEdit && p.data.recordStatus === "CURRENT" && (
              <div className="button-group">
                <button
                  type="button"
                  className="button secondary small"
                  onClick={(e) => open("VERIFICATION", e.currentTarget, p)}
                >
                  Record verification
                </button>
                <button
                  type="button"
                  className="button secondary small"
                  onClick={(e) => open("AUTHORIZATION", e.currentTarget, p)}
                >
                  Record authorization
                </button>
              </div>
            )}
            <EligibilityPanel
              data={data}
              policy={p}
              canEdit={canEdit}
              timezone={timezone}
              today={today}
              onUpdated={setData}
            />
            <details className="insurance-documents">
              <summary>
                Insurance documents (
                {data.documents.filter((d) => d.insurancePolicyId === p.id).length})
              </summary>
              {canEdit && <UploadForm patientId={data.patient.id} insurancePolicyId={p.id} />}
              <p className="muted-text">
                Files stay unavailable until the scanning worker reports them clean.
              </p>
              {data.documents
                .filter((d) => d.insurancePolicyId === p.id)
                .map((d) => (
                  <div className="insurance-document" key={d.id}>
                    <span>
                      <strong>{d.name}</strong>
                      <small>
                        {d.insurancePurpose?.toLowerCase().replaceAll("_", " ")} ·{" "}
                        {d.status.toLowerCase()}
                      </small>
                    </span>
                    {d.status === "CLEAN" && (
                      <a href={`/api/documents/${d.id}`} className="text-link">
                        Download
                      </a>
                    )}
                  </div>
                ))}
            </details>
          </section>
        ))}
      </div>
      <section className="card padded">
        <h3>Verification & authorization history</h3>
        <p className="muted-text">
          Original records remain unchanged. Policy or patient-detail changes require a new review.
          Amounts left blank are unknown.
        </p>
        {!data.evidence.length && (
          <p className="compact-empty">No verification or authorization records.</p>
        )}
        {data.evidence.map((e) => {
          const p = data.policies.find((p) => p.id === e.policyId),
            payload = e.payload;
          return (
            <details className="insurance-evidence" key={e.id}>
              <summary>
                {payload.kind === "VERIFICATION" &&
                  payload.environment === "SANDBOX" &&
                  "Simulated eligibility · "}
                {payload.kind === "VERIFICATION"
                  ? `${payload.serviceDate} · ${benefitLabels[payload.category]} · ${payload.status.toLowerCase().replaceAll("_", " ")}`
                  : payload.kind === "AUTHORIZATION"
                    ? `Authorization ${payload.number || "number pending"} · ${payload.status.toLowerCase()}`
                    : "Voided record"}{" "}
                · {p?.data.payerName}{" "}
                {!currentIds.has(e.id) && payload.kind !== "VOID" ? " · superseded / voided" : ""}
              </summary>
              <p>
                {e.actorName} · recorded {new Date(e.createdAt).toLocaleString()} · record{" "}
                {e.workspaceVersion}
              </p>
              {payload.kind !== "VOID" ? (
                <>
                  {payload.kind === "VERIFICATION" && payload.environment === "SANDBOX" && (
                    <p className="notice">
                      Simulation only — not real payer verification. This record does not clear
                      appointment preparation.
                    </p>
                  )}
                  <p>
                    External check {payload.checkedOn} · {payload.method.toLowerCase()} ·{" "}
                    {payload.reference}
                  </p>
                  <p>
                    {data.providers.find((p) => p.id === payload.providerId)?.name ||
                      "Recorded provider"}{" "}
                    ·{" "}
                    {data.locations.find((l) => l.id === payload.locationId)?.name ||
                      "Recorded location"}
                  </p>
                  {payload.kind === "AUTHORIZATION" ? (
                    <p>
                      Valid {payload.validFrom || "unknown"} – {payload.validThrough || "unknown"} ·{" "}
                      {payload.categories.map((c) => benefitLabels[c]).join(", ")}
                    </p>
                  ) : (
                    <dl className="details-grid">
                      {Object.entries(payload.benefits)
                        .filter(([k]) => !["currency", "notes"].includes(k))
                        .map(([k, v]) => (
                          <div key={k}>
                            <dt>
                              {
                                (
                                  {
                                    copay: "Copay (USD)",
                                    deductibleRemaining: "Deductible remaining (USD)",
                                    allowance: "Allowance (USD)",
                                    coinsurancePercent: "Coinsurance %",
                                  } as Record<string, string>
                                )[k]
                              }
                            </dt>
                            <dd>{v || "Unknown"}</dd>
                          </div>
                        ))}
                      <p>{payload.benefits.notes}</p>
                    </dl>
                  )}
                  <p className="preserve">{payload.notes}</p>
                  {(e.policyVersion !== p?.version ||
                    e.demographicsVersion !== data.patient.demographicsVersion) && (
                    <p className="notice">
                      Source details changed since this record. Re-review before relying on it.
                    </p>
                  )}
                </>
              ) : (
                <p>{payload.reason}</p>
              )}
              <p>
                Supporting documents:{" "}
                {e.documentIds
                  .map((id) => data.documents.find((d) => d.id === id)?.name || id)
                  .join(", ") || "None linked"}
              </p>
              {canEdit && currentIds.has(e.id) && (
                <button
                  type="button"
                  className="button ghost small"
                  onClick={(event) => open("VOID", event.currentTarget, p || null, e)}
                >
                  Void record
                </button>
              )}
            </details>
          );
        })}
      </section>
      <details className="card padded insurance-change-history">
        <summary>Insurance change history ({data.revisions.length})</summary>
        {data.revisions.map((r) => (
          <details key={r.id}>
            <summary>
              Record {r.workspaceVersion} · {r.actorName} · {new Date(r.createdAt).toLocaleString()}
            </summary>
            <dl className="insurance-history-comparison">
              {insuranceRevisionChanges(r.before, r.after).map((change) => (
                <div key={change.label}>
                  <dt>{change.label}</dt>
                  <dd>
                    {change.before} → {change.after}
                  </dd>
                </div>
              ))}
            </dl>
          </details>
        ))}
      </details>
      <dialog
        className="modal insurance-dialog"
        ref={dialog}
        aria-label={mode ? modeTitles[mode] : "Insurance editor"}
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
      >
        {mode && (
          <form
            key={`${mode}-${policy?.id || "new"}`}
            className="stack"
            onChangeCapture={() => setDirty(true)}
            onSubmit={(e) => {
              e.preventDefault();
              void save(e.currentTarget);
            }}
          >
            <h2>{modeTitles[mode]}</h2>
            {policy && (
              <p>
                {policy.data.payerName} · {policy.data.planName}
              </p>
            )}
            <fieldset disabled={pending} className="form-fields stack">
              {mode === "POLICY" && (
                <>
                  <p className="muted-text">
                    Current means this policy record is in use; it does not mean benefits are
                    verified. Editing details requires a new benefits / authorization review.
                  </p>
                  <div className="form-grid">
                    <Field label="Coverage type">
                      <select name="kind" defaultValue={policy?.data.kind || "VISION"}>
                        <option value="VISION">Vision</option>
                        <option value="MEDICAL">Medical</option>
                      </select>
                    </Field>
                    <Field label="Billing priority">
                      <select name="priority" defaultValue={policy?.data.priority || 1}>
                        <option value="1">Primary</option>
                        <option value="2">Secondary</option>
                        <option value="3">Tertiary</option>
                      </select>
                    </Field>
                  </div>
                  {(
                    [
                      ["payerName", "Payer name"],
                      ["planName", "Plan name"],
                      ["memberId", "Member / subscriber ID"],
                      ["groupNumber", "Group number"],
                      ["payerId", "Payer routing ID (optional)"],
                      ["payerPhone", "Payer phone (optional)"],
                    ] as const
                  ).map(([key, label]) => (
                    <Field key={key} label={label}>
                      <input
                        name={key}
                        defaultValue={policy?.data[key] || ""}
                        required={key === "payerName"}
                        maxLength={
                          key === "payerPhone"
                            ? 50
                            : key === "payerName" || key === "planName"
                              ? 150
                              : 100
                        }
                      />
                    </Field>
                  ))}
                  <Field label="Subscriber relationship">
                    <select name="relationship" defaultValue={policy?.data.relationship || "SELF"}>
                      <option value="SELF">Self — patient identity</option>
                      <option value="SPOUSE">Spouse</option>
                      <option value="CHILD">Child / dependent</option>
                      <option value="OTHER">Other</option>
                    </select>
                  </Field>
                  <details
                    open={
                      policy?.data.relationship !== undefined && policy.data.relationship !== "SELF"
                    }
                  >
                    <summary>Subscriber details (required when different from patient)</summary>
                    <div className="form-grid">
                      <Field label="Subscriber first name">
                        <input
                          name="subscriberFirstName"
                          defaultValue={policy?.data.subscriberFirstName || ""}
                          maxLength={100}
                        />
                      </Field>
                      <Field label="Subscriber last name">
                        <input
                          name="subscriberLastName"
                          defaultValue={policy?.data.subscriberLastName || ""}
                          maxLength={100}
                        />
                      </Field>
                      <Field label="Subscriber date of birth">
                        <input
                          type="date"
                          name="subscriberDob"
                          defaultValue={policy?.data.subscriberDob || ""}
                          max={today}
                        />
                      </Field>
                    </div>
                  </details>
                  <div className="form-grid">
                    <Field label="Effective from">
                      <input
                        type="date"
                        name="effectiveFrom"
                        defaultValue={policy?.data.effectiveFrom || ""}
                      />
                    </Field>
                    <Field label="Effective through">
                      <input
                        type="date"
                        name="effectiveThrough"
                        defaultValue={policy?.data.effectiveThrough || ""}
                      />
                    </Field>
                  </div>
                  <Field label="Policy record status">
                    <select
                      name="recordStatus"
                      defaultValue={policy?.data.recordStatus || "CURRENT"}
                    >
                      <option value="CURRENT">Current record</option>
                      <option value="ARCHIVED">Archived record</option>
                    </select>
                  </Field>
                  <Field label="Policy notes">
                    <textarea
                      name="notes"
                      rows={2}
                      maxLength={3000}
                      defaultValue={policy?.data.notes || ""}
                    />
                  </Field>
                </>
              )}
              {mode === "STATUS" && (
                <>
                  <Field label="Insurance choice">
                    <select name="insuranceStatus" defaultValue={data.patient.insuranceStatus}>
                      <option value="UNKNOWN">Unknown / needs review</option>
                      <option value="POLICIES">Use recorded coverage</option>
                      <option value="SELF_PAY">Self-pay for this patient record</option>
                      <option value="NONE_REPORTED">No insurance reported</option>
                    </select>
                  </Field>
                  <p className="muted-text">
                    Self-pay and no-insurance choices preserve policies and history. This choice
                    applies across the patient record; appointment-specific exceptions need staff
                    review.
                  </p>
                  <Field label="Reason / caller confirmation">
                    <textarea name="note" required minLength={3} maxLength={1000} />
                  </Field>
                </>
              )}
              {mode === "REQUIREMENTS" && (
                <>
                  <Field label="Coverage to review">
                    <select name="coverageKind" defaultValue={requirements.kind}>
                      <option value="UNSPECIFIED">Not selected</option>
                      <option value="VISION">Vision</option>
                      <option value="MEDICAL">Medical</option>
                    </select>
                  </Field>
                  <Field label="Benefit category">
                    <select name="category" defaultValue={requirements.category}>
                      {benefitCategories.map((c) => (
                        <option value={c} key={c}>
                          {benefitLabels[c]}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <label className="check">
                    <input
                      type="checkbox"
                      name="authorizationRequired"
                      defaultChecked={requirements.authorizationRequired}
                    />
                    Authorization required for this appointment
                  </label>
                  <p className="muted-text">
                    Confirm requirements from the payer or plan. The app does not infer
                    medical-versus-vision billing from the appointment reason.
                  </p>
                </>
              )}
              {mode === "VERIFICATION" && (
                <>
                  <div className="form-grid">
                    <Field label="Date of service">
                      <input type="date" name="serviceDate" defaultValue={serviceDate} required />
                    </Field>
                    <Field label="Benefit category">
                      <select name="category" defaultValue={requirements.category}>
                        {benefitCategories.map((c) => (
                          <option value={c} key={c}>
                            {benefitLabels[c]}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </div>
                  <Field label="Reported coverage status">
                    <select name="status" defaultValue="UNKNOWN">
                      <option value="UNKNOWN">Unknown</option>
                      <option value="ACTIVE">Active — externally checked</option>
                      <option value="INACTIVE">Inactive — externally reported</option>
                      <option value="UNABLE_TO_VERIFY">Unable to verify</option>
                    </select>
                  </Field>
                  {sourceFields}
                  <p className="muted-text">
                    Optional benefit amounts are USD. Leave unknown values blank; zero is an
                    explicit reported amount.
                  </p>
                  <div className="form-grid">
                    {(
                      [
                        ["copay", "Copay (USD)"],
                        ["deductibleRemaining", "Deductible remaining (USD)"],
                        ["allowance", "Allowance (USD)"],
                        ["coinsurancePercent", "Coinsurance %"],
                      ] as const
                    ).map(([key, label]) => (
                      <Field key={key} label={label}>
                        <input name={key} inputMode="decimal" maxLength={12} />
                      </Field>
                    ))}
                  </div>
                  <Field label="Benefit notes">
                    <textarea name="benefitsNotes" rows={2} maxLength={3000} />
                  </Field>
                  {supporting}
                </>
              )}
              {mode === "AUTHORIZATION" && (
                <>
                  <Field label="Authorization number">
                    <input name="number" maxLength={120} />
                  </Field>
                  <Field label="Authorization status">
                    <select
                      name="status"
                      value={authStatus}
                      onChange={(e) => setAuthStatus(e.target.value)}
                    >
                      <option value="PENDING">Pending</option>
                      <option value="APPROVED">Approved — externally confirmed</option>
                      <option value="DENIED">Denied</option>
                      <option value="CANCELLED">Cancelled</option>
                    </select>
                  </Field>
                  <div className="form-grid">
                    <Field label="Authorization valid from">
                      <input type="date" name="validFrom" required={authStatus === "APPROVED"} />
                    </Field>
                    <Field label="Authorization valid through">
                      <input type="date" name="validThrough" required={authStatus === "APPROVED"} />
                    </Field>
                  </div>
                  <fieldset className="insurance-benefit-options">
                    <legend>Authorized benefit categories</legend>
                    {benefitCategories.map((c) => (
                      <label className="check" key={c}>
                        <input
                          type="checkbox"
                          name="categories"
                          value={c}
                          defaultChecked={c === requirements.category}
                        />
                        {benefitLabels[c]}
                      </label>
                    ))}
                  </fieldset>
                  {sourceFields}
                  {supporting}
                  <p className="muted-text">
                    Recording this authorization does not request, cancel, or modify an
                    authorization with the payer.
                  </p>
                </>
              )}
              {mode === "VOID" && (
                <>
                  <p>
                    The original remains in history. Voiding it removes it from current preparation
                    checks.
                  </p>
                  <Field label="Reason for voiding">
                    <textarea name="reason" required minLength={3} maxLength={1000} />
                  </Field>
                </>
              )}
              {error && (
                <p className="notice error" role="alert">
                  {error}
                </p>
              )}
              <div className="button-group">
                <button type="button" className="button secondary" onClick={() => close()}>
                  Cancel
                </button>
                <button className="button primary" disabled={pending}>
                  {pending ? "Saving…" : "Save insurance record"}
                </button>
              </div>
            </fieldset>
          </form>
        )}
      </dialog>
    </div>
  );
}
