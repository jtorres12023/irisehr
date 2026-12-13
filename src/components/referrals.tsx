"use client";
import { clinicalVisitLabel } from "@/lib/demo/clinical-date";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { ReferralWorkspace } from "@/lib/referrals/service";
import {
  referralLabels,
  type ReferralData,
  type ReferralEventData,
} from "@/lib/referrals/contract";
import type { OrderData } from "@/lib/orders/contract";
import { recordStamp } from "@/lib/format";
import { ClinicalOrderForm } from "./clinical-order-form";
import { Field } from "./forms";
export function Referrals({ w }: { w: ReferralWorkspace }) {
  const router = useRouter(),
    [newOpen, setNewOpen] = useState(!!w.initialEncounter || !w.referrals.length),
    [encounter, setEncounter] = useState(w.initialEncounter),
    [catalog, setCatalog] = useState("");
  const base = `/patients/${w.patient.id}/referrals`,
    s = w.selected,
    d = s?.referral.data as ReferralData | undefined,
    o = s?.source.order.data as OrderData | undefined,
    get = (fd: FormData, key: string) => String(fd.get(key) ?? ""),
    common = s
      ? {
          patientId: w.patient.id,
          referralId: s.referral.id,
          version: s.version,
          basisFingerprint: s.basisFingerprint,
        }
      : {};
  return (
    <div className="stack">
      <p>
        <Link href="/referrals">Referral tracking inbox</Link> ·{" "}
        <Link href={`/patients/${w.patient.id}/orders`}>Patient orders & results</Link>
      </p>
      <section className="card padded stack">
        <div className="overview-section-heading">
          <h2>Patient referrals · {w.total}</h2>
          {w.canCreate && (
            <a href="#new-referral" className="button primary" onClick={() => setNewOpen(true)}>
              New referral
            </a>
          )}
        </div>
        {w.referrals.map((r) => {
          const v = r.data as ReferralData;
          return (
            <div className="subcard padded" key={r.id}>
              <Link href={`${base}?referral=${r.id}`}>
                {v.destination.name} · {v.destination.specialty}
              </Link>
              <p>Created {recordStamp(r.createdAt)}</p>
            </div>
          );
        })}
        {!w.referrals.length && <p>No referrals recorded.</p>}
        <nav className="button-group" aria-label="Patient referral pages">
          {w.page > 1 && <Link href={`${base}?page=${w.page - 1}`}>Previous referrals</Link>}
          {w.page * 25 < w.total && <Link href={`${base}?page=${w.page + 1}`}>Next referrals</Link>}
        </nav>
      </section>
      {s && d && o && (
        <section className="card padded stack" aria-label="Selected referral">
          <div>
            <p className="eyebrow">
              {o.catalog.code} · {o.eye} · Referral version {s.version}
            </p>
            <h2>{d.destination.name}</h2>
            <span className={`badge ${s.stage.toLowerCase()}`}>{referralLabels[s.stage]}</span>
          </div>
          <div className="form-grid">
            <div>
              <strong>Destination / specialty</strong>
              <p>{d.destination.specialty}</p>
              <p className="preserve">{d.destination.address || "Address not recorded"}</p>
              <p>
                Phone: {d.destination.phone || "not recorded"}
                <br />
                Fax: {d.destination.fax || "not recorded"}
              </p>
            </div>
            <div>
              <strong>Ordering clinician</strong>
              <p>
                {o.orderedBy.name} · {o.priority.toLowerCase()}
              </p>
              <p>
                {s.follow.owner?.name ?? "Unassigned"} · Due {s.follow.dueOn || "not set"}
                {s.overdue && s.active && " · Overdue"}
              </p>
              {o.encounter && (
                <Link href={`/encounters/${o.encounter.id}`}>
                  Linked exam recorded · {o.encounter.createdAt.slice(0, 10)} ·{" "}
                  {o.encounter.status.toLowerCase()} at ordering
                </Link>
              )}
            </div>
          </div>
          <div>
            <h3>Referral purpose</h3>
            <p className="preserve">{o.indication}</p>
            <h3>Requested outside records</h3>
            <p className="preserve">{d.requestedRecords || "None additionally specified"}</p>
            {o.instructions && (
              <>
                <h3>Original instructions</h3>
                <p className="preserve">{o.instructions}</p>
              </>
            )}
          </div>
          <p className="notice">
            Preparing or downloading a packet does not confirm dispatch or destination receipt. The
            original destination and request remain preserved; cancel and create a new referral for
            a destination correction.
          </p>
          <div className="button-group">
            <Link
              className="button primary"
              href={`/patients/${w.patient.id}/orders?order=${s.referral.orderId}`}
            >
              Record outside response and review
            </Link>
            <Link
              className="button secondary"
              href={`/patients/${w.patient.id}/orders?order=${s.referral.orderId}`}
            >
              Owner, dates & patient follow-through
            </Link>
          </div>
          <p>
            {s.source.results.filter((r) => !s.source.voided.includes(r.id)).length} current
            response receipts · {s.follow.stage.replaceAll("_", " ").toLowerCase()}. Receiving
            outside records does not acknowledge or close this referral.
          </p>
          {s.closed && !s.closedCurrent && s.stage !== "CANCELLED" && (
            <p className="notice">
              The earlier closure is historical. Current response or follow-through evidence
              requires attention again.
            </p>
          )}
          {s.active && (
            <>
              <details className="subcard padded">
                <summary>Prepare a manual outgoing packet</summary>
                <p>
                  Select each attachment explicitly. The cover and manifest are always included.
                  Only clean clinical documents and original signed exam PDFs with their addenda are
                  selectable.
                </p>
                <ClinicalOrderForm
                  kind="REFERRAL_PACKET_PREPARED"
                  submit="Prepare packet without sending"
                  payload={(fd) => ({
                    ...common,
                    documentIds: fd.getAll("documentIds").map(String),
                    encounterIds: fd.getAll("encounterIds").map(String),
                  })}
                >
                  <div>
                    <h4>Clinical documents · select up to 10</h4>
                    {w.selected!.documents.map((doc) => (
                      <label className="check" key={doc.id}>
                        <input type="checkbox" name="documentIds" value={doc.id} />
                        {doc.name} · {doc.mimeType} · {Math.ceil(doc.size / 1024)} KB
                      </label>
                    ))}
                    {!s.documents.length && (
                      <p>
                        No clean clinical documents available. Upload in the chart Documents tab,
                        wait for scanning, then reload.
                      </p>
                    )}
                  </div>
                  <div>
                    <h4>Original signed exams with addenda · select up to 5</h4>
                    {s.encounters.map((e) => (
                      <label className="check" key={e.id}>
                        <input type="checkbox" name="encounterIds" value={e.id} />
                        {clinicalVisitLabel(e)} · {e.signedBy} · version {e.version} ·{" "}
                        {e.id.slice(-6)} · {e.addenda.length} addenda
                      </label>
                    ))}
                  </div>
                  <p>Uncompressed contents, including cover and manifest, must fit within 25 MB.</p>
                </ClinicalOrderForm>
              </details>
              {s.lastPacket && (
                <div className="subcard padded">
                  <strong>Latest prepared packet</strong>
                  <p>
                    {recordStamp(s.lastPacket.createdAt)} ·{" "}
                    {s.packetCurrent
                      ? "Selected sources match current records"
                      : "Sources changed or unavailable — prepare a new packet"}
                  </p>
                  {s.packetCurrent && (
                    <a
                      className="button secondary"
                      href={`/api/referrals/${s.referral.id}/packets/${s.lastPacket.id}`}
                    >
                      Download prepared packet
                    </a>
                  )}
                </div>
              )}
              {s.lastPacket && s.packetCurrent && (
                <details className="subcard padded">
                  <summary>Record actual manual dispatch</summary>
                  <p>
                    This records a handoff that already occurred. It does not send a fax, letter or
                    electronic message, or confirm the destination accepted it.
                  </p>
                  <ClinicalOrderForm
                    kind="REFERRAL_DISPATCH_RECORDED"
                    submit="Record confirmed manual dispatch"
                    payload={(fd) => ({
                      ...common,
                      packetId: s.lastPacket!.id,
                      channel: get(fd, "channel"),
                      occurredAt: new Date(get(fd, "occurredAt") + "Z").toISOString(),
                      recipient: get(fd, "recipient"),
                      reference: get(fd, "reference"),
                      confirmed: fd.get("confirmed") === "on",
                    })}
                  >
                    <div className="form-grid">
                      <Field label="Dispatch method">
                        <select name="channel">
                          <option value="FAX">Manual fax</option>
                          <option value="MAIL">Mail</option>
                          <option value="HANDOFF">Physical handoff</option>
                          <option value="OTHER">Other manual method</option>
                        </select>
                      </Field>
                      <Field label="Actual dispatch time (UTC)">
                        <input
                          name="occurredAt"
                          type="datetime-local"
                          required
                          defaultValue={new Date().toISOString().slice(0, 16)}
                        />
                      </Field>
                      <Field label="Actual recipient / destination contact">
                        <input name="recipient" required minLength={3} maxLength={300} />
                      </Field>
                    </div>
                    <Field label="Dispatch reference / evidence">
                      <textarea name="reference" required minLength={3} maxLength={500} />
                    </Field>
                    <label className="check">
                      <input type="checkbox" name="confirmed" required />I confirmed the selected
                      packet was actually dispatched to the recorded destination.
                    </label>
                  </ClinicalOrderForm>
                </details>
              )}
              {w.canCreate && (
                <details className="subcard padded">
                  <summary>Clinician closure</summary>
                  {["COMPLETE", "EXCEPTION"].includes(s.follow.stage) ? (
                    <ClinicalOrderForm
                      kind="REFERRAL_CLOSED"
                      submit="Close referral with retained evidence"
                      payload={(fd) => ({
                        ...common,
                        mode: get(fd, "mode"),
                        note: get(fd, "note"),
                      })}
                    >
                      <Field label="Referral closure basis">
                        <select name="mode">
                          {s.follow.stage === "COMPLETE" ? (
                            <option value="COMPLETED">
                              Current response review and follow-through complete
                            </option>
                          ) : (
                            <option value="EXCEPTION">Current clinician exception</option>
                          )}
                        </select>
                      </Field>
                      <Field label="Referral closure explanation">
                        <textarea name="note" required minLength={3} maxLength={4000} />
                      </Field>
                    </ClinicalOrderForm>
                  ) : (
                    <p>
                      Complete current response review and required patient/clinical follow-through,
                      or record an explained clinician exception in the linked order before closure.
                    </p>
                  )}
                </details>
              )}
            </>
          )}
          {s.closedCurrent && w.canCreate && (
            <details className="subcard padded">
              <summary>Reopen referral tracking</summary>
              <ClinicalOrderForm
                kind="REFERRAL_REOPENED"
                submit="Reopen referral tracking"
                payload={(fd) => ({ ...common, note: get(fd, "note") })}
              >
                <Field label="Referral reopening explanation">
                  <textarea name="note" required minLength={3} maxLength={2000} />
                </Field>
              </ClinicalOrderForm>
            </details>
          )}
          <details className="subcard padded">
            <summary>Packet, dispatch and closure history · {s.events.length}</summary>
            {s.events.map((e) => {
              const v = e.data as ReferralEventData,
                p = s.packets.find((p) => p.id === v.packetId);
              return (
                <article className="subcard padded stack" key={e.id}>
                  <strong>
                    {e.kind.replaceAll("_", " ").toLowerCase()} · version {e.version} ·{" "}
                    {e.actorName}
                  </strong>
                  <p>{recordStamp(e.createdAt)}</p>
                  <p className="preserve">{v.note || v.reference || e.reason}</p>
                  {v.channel && (
                    <p>
                      {v.channel.toLowerCase()} · {v.recipient} ·{" "}
                      {v.occurredAt && recordStamp(v.occurredAt)}
                    </p>
                  )}
                  {p && (
                    <p className="preserve">
                      Prepared packet {p.id} · SHA-256 {p.sha256}.{" "}
                      <a href={`/api/referrals/${s.referral.id}/packets/${p.id}`}>
                        Retrieve packet if sources remain valid
                      </a>
                    </p>
                  )}
                  {s.voided.includes(e.id) && (
                    <strong>Dispatch entered in error — original retained</strong>
                  )}
                  {w.canCreate &&
                    s.stage !== "CANCELLED" &&
                    e.kind === "DISPATCH_RECORDED" &&
                    !s.voided.includes(e.id) && (
                      <details>
                        <summary>Mark this dispatch entered in error</summary>
                        <ClinicalOrderForm
                          kind="REFERRAL_DISPATCH_VOIDED"
                          submit="Retain dispatch and mark entered in error"
                          payload={(fd) => ({ ...common, dispatchId: e.id, note: get(fd, "note") })}
                        >
                          <Field label="Dispatch correction explanation">
                            <textarea name="note" required minLength={3} maxLength={2000} />
                          </Field>
                        </ClinicalOrderForm>
                      </details>
                    )}
                </article>
              );
            })}
          </details>
        </section>
      )}
      {w.canCreate && (
        <details
          className="card padded"
          id="new-referral"
          open={newOpen}
          onToggle={(e) => setNewOpen(e.currentTarget.open)}
        >
          <summary>New referral</summary>
          {!w.catalog.length ? (
            <p>
              An administrator must add an active Referral / outside consultation definition in the
              order catalog.{" "}
              {w.canCatalog && (
                <Link href="/settings/order-catalog">Configure referral catalog</Link>
              )}
            </p>
          ) : (
            <ClinicalOrderForm
              kind="REFERRAL_CREATED"
              submit="Create reviewed referral"
              onSuccess={(id) => router.push(`${base}?referral=${id}`)}
              payload={(fd) => ({
                patientId: w.patient.id,
                encounterId: encounter,
                encounterVersion: w.encounters.find((e) => e.id === encounter)?.version ?? 0,
                catalogVersionId: catalog,
                eye: get(fd, "eye"),
                priority: get(fd, "priority"),
                indication: get(fd, "indication"),
                instructions: get(fd, "instructions"),
                expectedOn: get(fd, "expectedOn"),
                requestedRecords: get(fd, "requestedRecords"),
                destination: {
                  name: get(fd, "destinationName"),
                  specialty: get(fd, "specialty"),
                  address: get(fd, "address"),
                  phone: get(fd, "phone"),
                  fax: get(fd, "fax"),
                },
              })}
            >
              <div className="form-grid">
                <Field label="Referral catalog definition">
                  <select required value={catalog} onChange={(e) => setCatalog(e.target.value)}>
                    <option value="">Choose a referral definition</option>
                    {w.catalog.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code} · {c.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Referral exam context">
                  <select value={encounter} onChange={(e) => setEncounter(e.target.value)}>
                    <option value="">Patient-level referral — no exam linked</option>
                    {w.encounters.map((e) => (
                      <option key={e.id} value={e.id}>
                        {clinicalVisitLabel(e)} · {e.status.toLowerCase()} · {e.id.slice(-6)}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Referral eye">
                  <select name="eye" required defaultValue="">
                    <option value="">Choose laterality</option>
                    <option value="OD">OD</option>
                    <option value="OS">OS</option>
                    <option value="OU">OU</option>
                    <option value="NA">Not applicable</option>
                  </select>
                </Field>
                <Field label="Referral priority">
                  <select name="priority">
                    <option value="ROUTINE">Routine</option>
                    <option value="URGENT">Urgent — arrange handling separately</option>
                  </select>
                </Field>
                <Field label="Expected outside response date">
                  <input name="expectedOn" type="date" />
                </Field>
              </div>
              <div className="form-grid">
                <Field label="Destination clinician / organization">
                  <input name="destinationName" required minLength={3} maxLength={200} />
                </Field>
                <Field label="Destination specialty">
                  <input name="specialty" required minLength={3} maxLength={160} />
                </Field>
                <Field label="Destination phone">
                  <input name="phone" maxLength={100} />
                </Field>
                <Field label="Destination fax">
                  <input name="fax" maxLength={100} />
                </Field>
              </div>
              <Field label="Destination address">
                <textarea name="address" maxLength={1000} />
              </Field>
              <Field label="Clinical referral purpose">
                <textarea name="indication" required minLength={3} maxLength={2000} />
              </Field>
              <Field label="Referral instructions">
                <textarea name="instructions" maxLength={4000} />
              </Field>
              <Field label="Requested outside records">
                <textarea name="requestedRecords" maxLength={3000} />
              </Field>
              <p>
                Creation records a referral request. Arrange urgent handling and external delivery
                separately.
              </p>
            </ClinicalOrderForm>
          )}
        </details>
      )}
    </div>
  );
}
