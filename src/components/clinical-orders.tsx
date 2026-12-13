"use client";
import { clinicalVisitLabel } from "@/lib/demo/clinical-date";
import { OrderFollowThrough } from "./order-follow-through";
import { followLabels } from "@/lib/orders/follow-contract";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ClinicalOrderWorkspace } from "@/lib/orders/service";
import type { OrderData } from "@/lib/orders/contract";
import { ClinicalOrderForm } from "./clinical-order-form";
import { Field } from "./forms";
import { recordStamp } from "@/lib/format";
const labels: Record<string, string> = {
  OPEN: "Awaiting results",
  RESULTS_RECEIVED: "Results received",
  CANCELLED: "Cancelled",
};
const actionLabels: Record<string, string> = {
  CREATED: "Order placed",
  RESULT_ADDED: "Result received — not reviewed",
  RESULT_VOIDED: "Result entered in error",
  CANCELLED: "Order cancelled",
};
export function ClinicalOrders({ w }: { w: ClinicalOrderWorkspace }) {
  const router = useRouter(),
    [encounter, setEncounter] = useState(w.initialEncounter),
    [catalog, setCatalog] = useState(""),
    [newOpen, setNewOpen] = useState(!!w.initialEncounter || !w.orders.length);
  const base = `/patients/${w.patient.id}/orders`,
    s = w.selected,
    data = s?.order.data as OrderData | undefined;
  const common = s
    ? {
        patientId: w.patient.id,
        orderId: s.order.id,
        version: s.order.version,
        basisFingerprint: s.basisFingerprint,
      }
    : {};
  const go = (id: string) => router.push(`${base}?order=${id}`);
  return (
    <div className="stack">
      <p>
        <Link href="/orders">Results & follow-through inbox</Link> ·{" "}
        <Link href={`/patients/${w.patient.id}/referrals`}>Patient referrals</Link>
      </p>
      <section className="card padded">
        <div className="overview-section-heading">
          <h2>Patient test orders · {w.total}</h2>
          {w.canOrder && (
            <a className="button primary" href="#new-order" onClick={() => setNewOpen(true)}>
              New test order
            </a>
          )}
        </div>
        <form className="form-grid" action={base} data-workspace-navigation>
          <Field label="Order status">
            <select name="state" defaultValue={w.filter}>
              <option value="ALL">All statuses</option>
              {Object.entries(labels).map(([k, v]) => (
                <option value={k} key={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
          <button className="button secondary" type="submit">
            Filter orders
          </button>
        </form>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Test / eye</th>
                <th>Receipt status</th>
                <th>Expected / priority</th>
                <th>Ordered</th>
              </tr>
            </thead>
            <tbody>
              {w.orders.map((o) => {
                const d = o.data as OrderData;
                return (
                  <tr key={o.id}>
                    <td>
                      <Link href={`${base}?order=${o.id}`}>{d.catalog.name}</Link>
                      <p>
                        {d.catalog.code} · {d.eye}
                      </p>
                    </td>
                    <td>{labels[o.status]}</td>
                    <td>
                      {d.expectedOn || "No date recorded"}
                      <p>{d.priority.toLowerCase()}</p>
                    </td>
                    <td>
                      {o.createdAt.toISOString().slice(0, 10)}
                      <p>{d.orderedBy.name}</p>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!w.orders.length && <p>No test orders match this view.</p>}
        <div className="button-group">
          {w.page > 1 && (
            <Link href={`${base}?state=${w.filter}&page=${w.page - 1}`}>Previous orders</Link>
          )}
          {w.page * 25 < w.total && (
            <Link href={`${base}?state=${w.filter}&page=${w.page + 1}`}>Next orders</Link>
          )}
        </div>
      </section>
      {s && data && (
        <section className="card padded stack" aria-label="Selected test order">
          <div>
            <p className="eyebrow">
              {data.catalog.code} · {data.eye} · version {s.order.version}
            </p>
            <h2>{data.catalog.name}</h2>
            <span className={`badge ${s.order.status.toLowerCase()}`}>
              {w.follow ? followLabels[w.follow.stage] : labels[s.order.status]}
            </span>
          </div>
          <div className="form-grid">
            <div>
              <strong>Ordered by</strong>
              <p>
                {data.orderedBy.name} · {recordStamp(s.order.createdAt)}
              </p>
            </div>
            <div>
              <strong>Exam context</strong>
              <p>
                {data.encounter ? (
                  <Link href={`/encounters/${data.encounter.id}`}>
                    {clinicalVisitLabel(data.encounter)} · {data.encounter.status.toLowerCase()} at
                    order · version {data.encounter.version}
                  </Link>
                ) : (
                  "No exam linked — patient-level order"
                )}
              </p>
            </div>
            <div>
              <strong>Destination</strong>
              <p>{data.destination || "Internal test"}</p>
            </div>
            <div>
              <strong>Expected result / priority</strong>
              <p>
                {data.expectedOn || "No date recorded"} · {data.priority.toLowerCase()}
              </p>
            </div>
          </div>
          <div>
            <h3>Indication</h3>
            <p className="preserve">{data.indication}</p>
            {data.catalog.instructions && (
              <>
                <h3>Catalog instructions at ordering</h3>
                <p className="preserve">{data.catalog.instructions}</p>
              </>
            )}
            {data.instructions && (
              <>
                <h3>Order instructions</h3>
                <p className="preserve">{data.instructions}</p>
              </>
            )}
          </div>
          <p className="notice">
            Receiving a result does not record clinician review or patient communication. Use the
            separate review and follow-through controls. Original signed exams are preserved.
          </p>
          <h3>Results · {s.results.filter((r) => !s.voided.includes(r.id)).length} current</h3>
          {!s.results.length && <p>No results recorded for this order.</p>}
          {s.results.map((r) => {
            const invalid = s.voided.includes(r.id),
              doc = s.documents.find((d) => d.id === r.documentId),
              snapshot = r.documentSnapshot as { name?: string; sha256?: string } | null,
              available =
                doc?.status === "CLEAN" &&
                doc.category === "CLINICAL" &&
                doc.sha256 === snapshot?.sha256;
            return (
              <article className="subcard padded stack" key={r.id} aria-label={`Result ${r.title}`}>
                <div>
                  <h4>{r.title}</h4>
                  <p>
                    {invalid
                      ? "Entered in error — retained original"
                      : w.follow?.review && w.follow.evidence.resultIds.includes(r.id)
                        ? `Acknowledged by ${w.follow.review.actorName}`
                        : "Received — awaiting clinical review"}
                  </p>
                  <p>
                    {r.sourceLabel} · Observed {r.observedOn || "date not recorded"}
                  </p>
                  <p>
                    Recorded by {r.actorName} · {recordStamp(r.createdAt)}
                  </p>
                </div>
                {r.text && <p className="preserve">{r.text}</p>}
                {r.documentId && (
                  <p>
                    {available ? (
                      <a href={`/api/documents/${r.documentId}`}>
                        Download linked document: {snapshot?.name}
                      </a>
                    ) : (
                      `Linked document unavailable: ${snapshot?.name ?? r.documentId}. Original link evidence is retained.`
                    )}
                  </p>
                )}
                {!invalid && w.canOrder && s.order.status !== "CANCELLED" && (
                  <details>
                    <summary>Mark this result entered in error</summary>
                    <p>
                      The original text and document link stay in history. Record a corrected result
                      separately.
                    </p>
                    <ClinicalOrderForm
                      kind="RESULT_VOIDED"
                      payload={() => ({ ...common, resultId: r.id })}
                      submit="Retain original and mark entered in error"
                    />
                  </details>
                )}
              </article>
            );
          })}
          {w.follow && (
            <OrderFollowThrough
              key={`follow:${s.order.id}:${w.follow.version}:${s.order.version}`}
              f={w.follow}
              patientId={w.patient.id}
              orderId={s.order.id}
              orderVersion={s.order.version}
              canReview={w.canOrder}
              today={w.today}
            />
          )}
          {s.order.status !== "CANCELLED" && (
            <details className="subcard padded" open={!s.results.length}>
              <summary>Record a manual result</summary>
              <ClinicalOrderForm
                kind="RESULT_ADDED"
                submit="Record result receipt"
                payload={(fd) => ({
                  ...common,
                  title: String(fd.get("title") ?? ""),
                  text: String(fd.get("text") ?? ""),
                  sourceLabel: String(fd.get("sourceLabel") ?? ""),
                  observedOn: String(fd.get("observedOn") ?? ""),
                  documentId: String(fd.get("documentId") ?? ""),
                  documentBasis:
                    w.documents.find((d) => d.id === fd.get("documentId"))?.basisFingerprint ?? "",
                })}
              >
                <div className="form-grid">
                  <Field label="Result title">
                    <input name="title" required minLength={3} maxLength={200} />
                  </Field>
                  <Field label="Result source">
                    <input
                      name="sourceLabel"
                      required
                      minLength={3}
                      maxLength={300}
                      placeholder="Manual test / outside report source"
                    />
                  </Field>
                  <Field label="Observed date (optional)">
                    <input name="observedOn" type="date" max={w.today} />
                  </Field>
                </div>
                <Field label="Original result text">
                  <textarea name="text" maxLength={12000} rows={6} />
                </Field>
                <Field label="Clean clinical document (optional)">
                  <select name="documentId">
                    <option value="">No document linked</option>
                    {w.documents.map((d) => (
                      <option value={d.id} key={d.id}>
                        {d.name} · {d.createdAt.toISOString().slice(0, 10)}
                      </option>
                    ))}
                  </select>
                </Field>
                <p>
                  Record text or select a clean document.{" "}
                  <Link href={`/patients/${w.patient.id}`}>Upload in the chart Documents tab</Link>,
                  then reload this order once scanning finishes.
                </p>
              </ClinicalOrderForm>
            </details>
          )}
          <details className="subcard padded">
            <summary>Original order and result history · {s.events.length}</summary>
            {s.events.map((e) => (
              <div className="subcard padded" key={e.id}>
                <strong>
                  {actionLabels[e.kind]} · version {e.version}
                </strong>
                <p>
                  {e.actorName} · {e.createdAt.toISOString()}
                </p>
                <p className="preserve">{e.reason}</p>
                {e.targetResultId && (
                  <p>
                    Result:{" "}
                    {s.results.find((r) => r.id === e.targetResultId)?.title ?? e.targetResultId}
                  </p>
                )}
              </div>
            ))}
          </details>
          {w.canOrder && s.order.status !== "CANCELLED" && (
            <details className="subcard padded">
              <summary>Cancel this order</summary>
              <p>
                Cancellation preserves the original order, every result and all attributed history.
                It does not assert result review or notify anyone.
              </p>
              <ClinicalOrderForm
                kind="CANCELLED"
                payload={() => common}
                submit="Cancel order and retain history"
              />
            </details>
          )}
        </section>
      )}
      {w.canOrder && (
        <details
          className="card padded"
          id="new-order"
          aria-label="New test order"
          open={newOpen}
          onToggle={(e) => setNewOpen(e.currentTarget.open)}
        >
          <summary>New test order</summary>
          {!w.catalog.length ? (
            <p>
              An administrator must add an active test catalog item before ordering.{" "}
              {w.canCatalog && (
                <Link href="/settings/order-catalog">Configure test order catalog</Link>
              )}
            </p>
          ) : (
            <ClinicalOrderForm
              kind="CREATED"
              onSuccess={go}
              submit="Place reviewed test order"
              payload={(fd) => ({
                patientId: w.patient.id,
                encounterId: encounter,
                encounterVersion: w.encounters.find((e) => e.id === encounter)?.version ?? 0,
                catalogVersionId: catalog,
                eye: String(fd.get("eye") ?? ""),
                priority: String(fd.get("priority") ?? ""),
                indication: String(fd.get("indication") ?? ""),
                instructions: String(fd.get("instructions") ?? ""),
                destination: String(fd.get("destination") ?? ""),
                expectedOn: String(fd.get("expectedOn") ?? ""),
              })}
            >
              <div className="form-grid">
                <Field label="Test catalog item">
                  <select value={catalog} required onChange={(e) => setCatalog(e.target.value)}>
                    <option value="">Choose a reviewed test definition</option>
                    {w.catalog.map((c) => (
                      <option value={c.id} key={c.id}>
                        {c.code} · {c.name} · {c.kind === "INTERNAL_TEST" ? "Internal" : "External"}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Exam context">
                  <select value={encounter} onChange={(e) => setEncounter(e.target.value)}>
                    <option value="">Patient-level order — no exam linked</option>
                    {w.encounters.map((e) => (
                      <option value={e.id} key={e.id}>
                        {clinicalVisitLabel(e)} · {e.status.toLowerCase()} · {e.id.slice(-6)}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Eye">
                  <select name="eye" required defaultValue="">
                    <option value="">Choose laterality</option>
                    <option value="OD">OD</option>
                    <option value="OS">OS</option>
                    <option value="OU">OU</option>
                    <option value="NA">Not applicable</option>
                  </select>
                </Field>
                <Field label="Priority">
                  <select name="priority">
                    <option value="ROUTINE">Routine</option>
                    <option value="URGENT">Urgent — arrange handling separately</option>
                  </select>
                </Field>
                <Field label="Expected result date (optional)">
                  <input name="expectedOn" type="date" min={w.today} />
                </Field>
                <Field label="External test destination">
                  <input
                    name="destination"
                    maxLength={300}
                    required={w.catalog.find((c) => c.id === catalog)?.kind === "EXTERNAL_TEST"}
                  />
                </Field>
              </div>
              {w.catalog.find((c) => c.id === catalog)?.instructions && (
                <p className="notice preserve">
                  {w.catalog.find((c) => c.id === catalog)?.instructions}
                </p>
              )}
              <Field label="Clinical indication">
                <textarea name="indication" required minLength={3} maxLength={2000} />
              </Field>
              <Field label="Order instructions">
                <textarea name="instructions" maxLength={4000} />
              </Field>
              <p>
                Placing this order creates an internal record. Arrange testing, urgent handling and
                outside delivery separately.
              </p>
            </ClinicalOrderForm>
          )}
        </details>
      )}
      {w.canCatalog && (
        <p>
          <Link href="/settings/order-catalog">Manage test order catalog</Link>
        </p>
      )}
    </div>
  );
}
