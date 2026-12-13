"use client";
import { useEffect, useRef, useState } from "react";
import { formatInTimeZone } from "date-fns-tz";
import { insuranceAction } from "@/app/insurance-actions";
import {
  scenarios,
  simulatedPayers,
  simulatorId,
  verificationStatus,
  type EligibilityView,
} from "@/lib/eligibility/contract";
import {
  benefitCategories,
  benefitLabels,
  type InsuranceData,
  type PolicyView,
} from "@/lib/insurance/contract";
import { Field } from "./forms";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
export function EligibilityPanel({
  data,
  policy,
  canEdit,
  timezone,
  today,
  onUpdated,
}: {
  data: InsuranceData;
  policy: PolicyView;
  canEdit: boolean;
  timezone: string;
  today: string;
  onUpdated: (data: InsuranceData) => void;
}) {
  const [mode, setMode] = useState<"REQUEST" | "REVIEW" | null>(null),
    [selected, setSelected] = useState<EligibilityView | null>(null),
    [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [dirty, setDirty] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null),
    opener = useRef<HTMLElement | null>(null),
    key = useRef(""),
    captured = useRef({ data, policy });
  useUnsavedPatientChanges(!!mode && dirty);
  useEffect(() => {
    if (mode && !dialog.current?.open) dialog.current?.showModal();
  }, [mode]);
  const requests = data.eligibilityRequests.filter((r) => r.snapshot.policy.id === policy.id);
  function openRequest(button: HTMLElement, retry: EligibilityView | null = null) {
    captured.current = { data, policy };
    key.current = crypto.randomUUID();
    opener.current = button;
    setSelected(retry);
    setMode("REQUEST");
    setError("");
    setMessage("");
    setDirty(false);
  }
  function openReview(button: HTMLElement, request: EligibilityView) {
    captured.current = { data, policy };
    opener.current = button;
    setSelected(request);
    setMode("REVIEW");
    setError("");
    setMessage("");
    setDirty(false);
  }
  function close(force = false) {
    if (pending) return;
    if (!force && dirty && !window.confirm("Discard these unsaved eligibility entries?")) return;
    dialog.current?.close();
    setMode(null);
    setDirty(false);
    opener.current?.focus({ preventScroll: true });
  }
  async function run(form: HTMLFormElement) {
    const fd = new FormData(form),
      value = (name: string) => String(fd.get(name) || ""),
      frozen = captured.current;
    setPending(true);
    setError("");
    try {
      const response = await insuranceAction(
        "ELIGIBILITY_REQUEST",
        {
          patientId: frozen.data.patient.id,
          policyId: frozen.policy.id,
          version: frozen.data.patient.insuranceVersion,
          demographicsVersion: frozen.data.patient.demographicsVersion,
          policyVersion: frozen.policy.version,
          idempotencyKey: key.current,
          adapterId: simulatorId,
          payerId: value("payerId"),
          providerId: value("providerId"),
          locationId: value("locationId"),
          serviceDate: value("serviceDate"),
          category: value("category"),
          scenario: value("scenario"),
          ...(frozen.data.appointment ? { appointmentId: frozen.data.appointment.id } : {}),
          ...(selected ? { retryOfId: selected.id } : {}),
        },
        frozen.data.appointment?.id,
      );
      if (!response.ok || !response.data) {
        setError(response.error || "Request failed. Your entries remain here.");
        return;
      }
      const completed = response.data.eligibilityRequests.find(
        (r) => r.id === response.eligibilityId,
      );
      onUpdated(response.data);
      captured.current = { data: response.data, policy: frozen.policy };
      setDirty(false);
      if (completed) {
        setSelected(completed);
        setMode("REVIEW");
      } else {
        dialog.current?.close();
        setMode(null);
        setMessage("Request recorded. Refresh the page to inspect its history.");
      }
    } catch {
      setError(
        "Connection interrupted. Retry this unchanged request to retrieve its recorded result without creating a second check.",
      );
    } finally {
      setPending(false);
    }
  }
  async function review(form: HTMLFormElement, decision: "ACCEPT" | "DISMISS") {
    if (!selected?.result) return;
    const fd = new FormData(form),
      frozen = captured.current;
    setPending(true);
    setError("");
    try {
      const response = await insuranceAction(
        "ELIGIBILITY_REVIEW",
        {
          patientId: frozen.data.patient.id,
          resultId: selected.result.id,
          version: frozen.data.patient.insuranceVersion,
          demographicsVersion: frozen.data.patient.demographicsVersion,
          decision,
          note: String(fd.get("note") || ""),
          identityReviewed: fd.has("identityReviewed"),
          acknowledgeWarnings: fd.has("acknowledgeWarnings"),
        },
        frozen.data.appointment?.id,
      );
      if (!response.ok || !response.data) {
        setError(response.error || "Review failed. Your notes remain here.");
        return;
      }
      onUpdated(response.data);
      setDirty(false);
      setMessage(
        decision === "ACCEPT"
          ? "Simulation review recorded. Actual benefit verification is still needed."
          : "Eligibility response dismissed; its original source remains in history.",
      );
      dialog.current?.close();
      setMode(null);
      opener.current?.focus({ preventScroll: true });
    } catch {
      setError("Connection interrupted. Refresh to check review history before retrying.");
    } finally {
      setPending(false);
    }
  }
  const frozen = captured.current,
    snapshot = selected?.snapshot,
    result = selected?.result,
    normalized = result?.normalized;
  const frozenAppointment = frozen.data.appointment;
  const requestDefaults = {
    providerId:
      selected?.snapshot.provider.id ||
      frozenAppointment?.providerId ||
      frozen.data.providers[0]?.id ||
      "",
    locationId:
      selected?.snapshot.location.id ||
      frozenAppointment?.locationId ||
      frozen.data.locations[0]?.id ||
      "",
    serviceDate:
      selected?.snapshot.serviceDate ||
      (frozenAppointment
        ? formatInTimeZone(new Date(frozenAppointment.startsAt), timezone, "yyyy-MM-dd")
        : today),
    category: selected?.snapshot.category || frozenAppointment?.requirements.category || "EXAM",
    payerId:
      selected?.snapshot.payerId ||
      simulatedPayers.find((p) => p.kind === frozen.policy.data.kind)!.id,
  };
  const renderScope = (r: EligibilityView) => (
    <dl className="details-grid eligibility-scope">
      <div>
        <dt>Patient</dt>
        <dd>
          {r.snapshot.patient.firstName} {r.snapshot.patient.lastName} · DOB{" "}
          {r.snapshot.patient.dateOfBirth}
        </dd>
      </div>
      <div>
        <dt>Plan / member</dt>
        <dd>
          {r.snapshot.policy.data.payerName} · {r.snapshot.policy.data.planName} · ••••
          {r.snapshot.policy.data.memberId.slice(-4)}
          <details>
            <summary>Show full member ID</summary>
            <span>{r.snapshot.policy.data.memberId}</span>
          </details>
        </dd>
      </div>
      <div>
        <dt>Service date / benefit</dt>
        <dd>
          {r.snapshot.serviceDate} · {benefitLabels[r.snapshot.category]}
        </dd>
      </div>
      <div>
        <dt>Provider / location</dt>
        <dd>
          {r.snapshot.provider.name} · {r.snapshot.location.name}
        </dd>
      </div>
    </dl>
  );
  return (
    <div className="eligibility-panel">
      {canEdit && policy.data.recordStatus === "CURRENT" && (
        <button
          type="button"
          className="button secondary small"
          onClick={(e) => openRequest(e.currentTarget)}
        >
          Check eligibility · simulator
        </button>
      )}
      <p className="muted-text eligibility-sandbox-note">
        Local simulation only. Live payer connections are not configured.
      </p>
      {message && (
        <p className="notice success" role="status">
          {message}
        </p>
      )}
      {!!requests.length && (
        <details className="eligibility-history" open>
          <summary>Eligibility checks ({requests.length})</summary>
          {requests.map((r) => (
            <article className="eligibility-history-entry" key={r.id}>
              <div>
                <strong>
                  Simulation · {r.snapshot.serviceDate} · {benefitLabels[r.snapshot.category]}
                </strong>
                <p>
                  {r.result
                    ? r.result.outcome === "RESPONSE"
                      ? `${r.result.normalized?.coverageStatus.toLowerCase()} plan · ${r.result.normalized?.serviceStatus.toLowerCase().replaceAll("_", " ")} service`
                      : `${r.result.outcome.toLowerCase()} · ${r.result.errorCode}`
                    : "No response recorded"}
                </p>
                <small>
                  {r.actorName} · {new Date(r.createdAt).toLocaleString()}
                  {r.retryOfId ? " · retry of an earlier request" : ""}
                </small>
                {r.result?.review && (
                  <p>
                    {r.result.review.decision === "ACCEPT" ? "Simulation reviewed" : "Dismissed"} ·{" "}
                    {r.result.review.actorName}
                  </p>
                )}
              </div>
              <div className="button-group">
                <button
                  type="button"
                  className="button secondary small"
                  onClick={(e) => openReview(e.currentTarget, r)}
                >
                  {r.result?.review ? "View result" : "Review response"}
                </button>
                {canEdit && (
                  <button
                    type="button"
                    className="button ghost small"
                    onClick={(e) => openRequest(e.currentTarget, r)}
                  >
                    Run another check
                  </button>
                )}
              </div>
            </article>
          ))}
        </details>
      )}
      <dialog
        ref={dialog}
        className="modal eligibility-dialog"
        aria-label={
          mode === "REQUEST" ? "Request simulated eligibility" : "Review eligibility response"
        }
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
      >
        {mode === "REQUEST" && (
          <form
            className="stack"
            key={`request-${selected?.id || "new"}`}
            onChangeCapture={() => {
              key.current = crypto.randomUUID();
              setDirty(true);
            }}
            onSubmit={(e) => {
              e.preventDefault();
              void run(e.currentTarget);
            }}
          >
            <h2>Request simulated eligibility</h2>
            <p className="notice">
              No payer is contacted. These fictional results cannot verify actual benefits or
              complete appointment preparation.
            </p>
            <p>
              <strong>
                {frozen.data.patient.firstName} {frozen.data.patient.lastName}
              </strong>{" "}
              · DOB {frozen.data.patient.dateOfBirth}
              <br />
              {frozen.policy.data.payerName} · {frozen.policy.data.planName} · member ending{" "}
              {frozen.policy.data.memberId.slice(-4) || "missing"}
            </p>
            <fieldset disabled={pending} className="form-fields stack">
              <Field label="Eligibility provider">
                <input value="Local eligibility simulator" readOnly />
              </Field>
              <Field label="Test payer route">
                <select name="payerId" defaultValue={requestDefaults.payerId}>
                  {simulatedPayers
                    .filter((p) => p.kind === frozen.policy.data.kind)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </Field>
              <p className="muted-text">
                The test route does not establish support for your actual payer, including VSP.
              </p>
              <div className="form-grid">
                <Field label="Eligibility service date">
                  <input
                    name="serviceDate"
                    type="date"
                    defaultValue={requestDefaults.serviceDate}
                    readOnly={!!frozenAppointment}
                    required
                  />
                </Field>
                <Field label="Eligibility benefit category">
                  <select
                    name="category"
                    defaultValue={requestDefaults.category}
                    disabled={!!frozenAppointment}
                  >
                    {benefitCategories.map((c) => (
                      <option value={c} key={c}>
                        {benefitLabels[c]}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <div className="form-grid">
                <Field label="Eligibility provider for service">
                  <select
                    name="providerId"
                    defaultValue={requestDefaults.providerId}
                    disabled={!!frozenAppointment}
                    required
                  >
                    {frozen.data.providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Eligibility location">
                  <select
                    name="locationId"
                    defaultValue={requestDefaults.locationId}
                    disabled={!!frozenAppointment}
                    required
                  >
                    {frozen.data.locations.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              {frozenAppointment && (
                <>
                  <input type="hidden" name="category" value={requestDefaults.category} />
                  <input type="hidden" name="providerId" value={requestDefaults.providerId} />
                  <input type="hidden" name="locationId" value={requestDefaults.locationId} />
                  <p className="muted-text">
                    Service scope follows this appointment. Set its insurance needs before checking
                    eligibility.
                  </p>
                </>
              )}
              <Field label="Simulation scenario">
                <select name="scenario" defaultValue={selected?.snapshot.scenario || "ACTIVE"}>
                  {Object.entries(scenarios).map(([value, label]) => (
                    <option value={value} key={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </Field>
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
                  {pending ? "Checking…" : "Run eligibility simulation"}
                </button>
              </div>
            </fieldset>
          </form>
        )}
        {mode === "REVIEW" && selected && (
          <div className="stack">
            <h2>Review eligibility response</h2>
            <p className="notice">
              SANDBOX · Local simulator. This response is fictional and cannot verify actual
              coverage, authorize services, or guarantee payment.
            </p>
            {renderScope(selected)}
            {!result && (
              <p className="notice">
                The request was recorded but no response is available. Refresh its history or
                explicitly start another check. Do not assume coverage from a pending request.
              </p>
            )}
            {result && (
              <>
                <p className="muted-text">
                  Received {new Date(result.createdAt).toLocaleString()} ·{" "}
                  {normalized?.transactionId || result.errorCode}
                </p>
                {normalized ? (
                  <>
                    <div className="eligibility-result-status">
                      <p>
                        <strong>Plan coverage:</strong> {normalized.coverageStatus.toLowerCase()}
                      </p>
                      <p>
                        <strong>Requested service:</strong>{" "}
                        {normalized.serviceStatus.toLowerCase().replaceAll("_", " ")}
                      </p>
                      <p>
                        <strong>Information:</strong> {normalized.completeness.toLowerCase()}
                      </p>
                    </div>
                    <dl className="details-grid">
                      {(
                        [
                          ["copay", "Copay (USD)"],
                          ["deductibleRemaining", "Deductible remaining (USD)"],
                          ["allowance", "Allowance (USD)"],
                          ["coinsurancePercent", "Coinsurance %"],
                        ] as const
                      ).map(([key, label]) => (
                        <div key={key}>
                          <dt>{label}</dt>
                          <dd>{normalized.benefits[key] ?? "Unknown — not returned"}</dd>
                        </div>
                      ))}
                      <div>
                        <dt>Provider in network</dt>
                        <dd>
                          {normalized.inNetwork === null
                            ? "Unknown — not returned"
                            : normalized.inNetwork
                              ? "Yes"
                              : "No"}
                        </dd>
                      </div>
                      <div>
                        <dt>Authorization required</dt>
                        <dd>
                          {normalized.authorizationRequired === null
                            ? "Unknown — not returned"
                            : normalized.authorizationRequired
                              ? "Reported as required"
                              : "Reported as not required"}
                        </dd>
                      </div>
                    </dl>
                    <p className="muted-text">
                      Missing amounts remain unknown. This response does not change your coverage
                      record, billing amounts, or appointment authorization requirements.
                    </p>
                    {!!normalized.warnings.length && (
                      <div className="notice">
                        <strong>Review missing information and warnings</strong>
                        <ul>
                          {normalized.warnings.map((w, i) => (
                            <li key={i}>{w}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <details>
                      <summary>Additional source notes</summary>
                      <p>{normalized.notes}</p>
                    </details>
                    <p>
                      If recorded, this creates a{" "}
                      <strong>
                        simulated {verificationStatus(normalized).toLowerCase()} verification
                      </strong>{" "}
                      with source history. It does not replace real verification.
                    </p>
                  </>
                ) : (
                  <p role="alert" className="notice error">
                    {result.errorMessage} A failed or rejected request cannot be recorded as an
                    active or inactive benefit determination.
                  </p>
                )}
                {result.review ? (
                  <div className="notice">
                    <strong>
                      {result.review.decision === "ACCEPT"
                        ? "Simulation review recorded"
                        : "Response dismissed"}
                    </strong>
                    <p>
                      {result.review.actorName} ·{" "}
                      {new Date(result.review.createdAt).toLocaleString()}
                    </p>
                    <p>{result.review.note}</p>
                  </div>
                ) : (
                  canEdit && (
                    <form
                      className="stack"
                      onChangeCapture={() => {
                        setDirty(true);
                        setError("");
                      }}
                      onSubmit={(e) => {
                        e.preventDefault();
                        const submitter = (e.nativeEvent as SubmitEvent)
                          .submitter as HTMLButtonElement | null;
                        void review(
                          e.currentTarget,
                          submitter?.value === "DISMISS" ? "DISMISS" : "ACCEPT",
                        );
                      }}
                    >
                      <fieldset disabled={pending} className="form-fields stack">
                        <Field label="Eligibility review note">
                          <textarea name="note" required minLength={3} maxLength={1000} rows={2} />
                        </Field>
                        {normalized && (
                          <>
                            <label className="check">
                              <input type="checkbox" name="identityReviewed" />I reviewed the
                              patient, plan, member ID, service date, benefit, provider and
                              location. This is a simulation.
                            </label>
                            {(normalized.completeness === "PARTIAL" ||
                              normalized.warnings.length > 0) && (
                              <label className="check">
                                <input type="checkbox" name="acknowledgeWarnings" />I reviewed the
                                warnings and understand that missing information remains unknown.
                              </label>
                            )}
                          </>
                        )}
                        {error && (
                          <p className="notice error" role="alert">
                            {error}
                          </p>
                        )}
                        <div className="button-group">
                          {normalized && (
                            <button
                              className="button primary"
                              name="decision"
                              value="ACCEPT"
                              disabled={pending}
                            >
                              Record simulation review
                            </button>
                          )}
                          <button
                            className="button secondary"
                            name="decision"
                            value="DISMISS"
                            disabled={pending}
                          >
                            Dismiss response
                          </button>
                        </div>
                      </fieldset>
                    </form>
                  )
                )}
                <details className="eligibility-original">
                  <summary>Original source response</summary>
                  <pre>{result.rawPayload || "No response body was returned."}</pre>
                </details>
              </>
            )}
            <button
              type="button"
              className="button secondary"
              disabled={pending}
              onClick={() => close()}
            >
              Close response
            </button>
          </div>
        )}
      </dialog>
    </div>
  );
}
