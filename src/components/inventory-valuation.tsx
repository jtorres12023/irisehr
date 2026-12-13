"use client";
import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { ValuationWorkspace as W, ValuationEvidence } from "@/lib/inventory/valuation-service";
import { valuationAction, valuationPreviewAction } from "@/app/valuation-actions";
import { money, moneyInput } from "@/lib/billing/contract";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
function Review() {
  return (
    <>
      <label>
        Evidence / reason
        <input name="reason" required minLength={3} maxLength={1000} />
      </label>
      <label className="billing-check">
        <input type="checkbox" name="reviewed" required />I reviewed the cost evidence and this
        action
      </label>
    </>
  );
}
export function InventoryValuation({ w }: { w: W }) {
  const router = useRouter(),
    [busy, start] = useTransition(),
    [error, setError] = useState(""),
    [dirty, setDirty] = useState(false),
    [preview, setPreview] = useState<ValuationEvidence | null>(null),
    retry = useRef<{ fingerprint: string; key: string } | null>(null);
  useUnsavedPatientChanges(dirty);
  const p = w.evidence;
  function url(extra: Record<string, string | number> = {}) {
    const q = new URLSearchParams({ from: w.from, through: w.through, search: w.search });
    if (w.saved) q.set("capture", w.saved.id);
    for (const [k, v] of Object.entries(extra)) v === "" ? q.delete(k) : q.set(k, String(v));
    return "/inventory/valuation?" + q;
  }
  function pager(key: string, current: number, total: number) {
    return (
      <nav className="billing-actions" aria-label={key}>
        <span>
          Page {current} · {total} records
        </span>
        {current > 1 && <Link href={url({ [key]: current - 1 })}>Previous</Link>}
        {current * 20 < total && <Link href={url({ [key]: current + 1 })}>Next</Link>}
      </nav>
    );
  }
  async function save(kind: "POLICY" | "BASIS" | "CAPTURE", data: Record<string, unknown>) {
    setError("");
    const fingerprint = JSON.stringify({ kind, data });
    if (retry.current?.fingerprint !== fingerprint)
      retry.current = { fingerprint, key: crypto.randomUUID() };
    const r = await valuationAction(kind, { ...data, operationKey: retry.current.key });
    if (!r.ok) {
      setError(r.error);
      return;
    }
    retry.current = null;
    setDirty(false);
    setPreview(null);
    if (kind === "CAPTURE") router.push(url({ capture: r.id }));
    router.refresh();
  }
  function reviewed(fd: FormData) {
    return { reason: String(fd.get("reason") || ""), reviewed: fd.get("reviewed") === "on" };
  }
  return (
    <>
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      <section className="card padded">
        <h2>{w.saved ? "Frozen valuation capture" : "Current valuation evidence"}</h2>
        <p>
          {w.saved
            ? `Captured ${w.saved.createdAt} by ${w.saved.actorName}. ${w.saved.reason}`
            : "Current evidence for the selected recording-date cutoff; later reviewed cost inputs may change a fresh calculation."}
        </p>
        <p>
          <strong>FIFO · recording order · USD · synthetic local evidence</strong>
        </p>
        <p>
          Receipt costs come from receiving. Positive opening, count and adjustment costs require
          reviewed evidence. Unknown costs remain unpriced. FIFO is independent of physical lot
          selection. Optical delivery and restocked-return costs are available as separate reviewed
          accounting sources; nonstock lab costs are not inferred.
        </p>
        {w.saved ? (
          <div className="billing-actions">
            <Link className="button secondary" href={url({ capture: "" })}>
              Return to current evidence
            </Link>
            {["summary", "stocks", "movements", "sources", "exceptions", "cost-inputs"].map(
              (kind) => (
                <a
                  className="button secondary"
                  key={kind}
                  href={`/api/inventory/valuations/${w.saved!.id}/export?kind=${kind}`}
                >
                  {kind} CSV
                </a>
              ),
            )}
          </div>
        ) : (
          <form className="billing-actions" data-workspace-navigation action="/inventory/valuation">
            <label>
              From
              <input name="from" type="date" defaultValue={w.from} required />
            </label>
            <label>
              Through
              <input name="through" type="date" defaultValue={w.through} required />
            </label>
            <label>
              Find item or location
              <input name="search" defaultValue={w.search} maxLength={100} />
            </label>
            <button className="button secondary">Apply filters</button>
          </form>
        )}
        <div className="report-metric-grid">
          <article className="report-metric">
            <h3>Known cost subtotal</h3>
            <p className="report-value">{money(p.totalKnownMinor)}</p>
          </article>
          <article className="report-metric">
            <h3>Complete inventory value</h3>
            <p className="report-value">
              {p.totalValueMinor === null ? "Unavailable" : money(p.totalValueMinor)}
            </p>
          </article>
          <article className="report-metric">
            <h3>Cost exceptions</h3>
            <p className="report-value">{p.issues.length}</p>
          </article>
        </div>
        <p>
          Totals cover the practice at cutoff; the search filters the stock table. A known subtotal
          excludes unpriced quantities and is not a complete value. Source history is ordered by
          canonical recording timestamp and identifier, rather than service or effective date.
        </p>
        <details>
          <summary>Acquisition journal comparison</summary>
          <p>
            Period receipt acquisition input: {money(p.receiptCostMinor)} · acquisition journal
            debits: {money(p.journalAcquisitionMinor)} · difference:{" "}
            {money(p.unpostedAcquisitionMinor)}.
          </p>
          <p>
            This compares gross purchase inputs with existing receipt journals. It does not
            reconcile carrying value to the general ledger or post valuation, losses, supplier
            credits or cost of goods sold.
          </p>
        </details>
      </section>
      {!w.saved && (
        <section className="card padded">
          <h2>Costing policy</h2>
          {w.livePolicy ? (
            <p>
              FIFO_RECORDED_V1 adopted by {w.livePolicy.actorName} on {w.livePolicy.createdAt}.{" "}
              {w.livePolicy.reason}
            </p>
          ) : (
            <>
              <p>
                Review the fixed FIFO policy before assigning costs or saving captures. Inbound
                costs are consumed oldest first within each item/location; transfers carry their
                consumed costs. Returns show inventory cost removed, independently of a supplier
                credit. Exact reversal costs are restored where evidence permits; consumed incoming
                layers require further review.
              </p>
              <form
                className="billing-form"
                onChange={() => setDirty(true)}
                onSubmit={(event) => {
                  event.preventDefault();
                  const fd = new FormData(event.currentTarget);
                  start(() => save("POLICY", reviewed(fd)));
                }}
              >
                <Review />
                <button disabled={busy}>Adopt FIFO policy</button>
              </form>
            </>
          )}
        </section>
      )}
      <section className="card padded">
        <h2>Stock value at cutoff</h2>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Item / location</th>
                <th>Opening quantity</th>
                <th>Opening known cost</th>
                <th>Quantity change</th>
                <th>Known cost change</th>
                <th>Closing quantity</th>
                <th>Unpriced quantity</th>
                <th>Closing known cost</th>
                <th>Complete value</th>
              </tr>
            </thead>
            <tbody>
              {p.rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <Link href={`/inventory/${r.itemId}`}>
                      {r.sku} · {r.name}
                    </Link>
                    <br />
                    {r.location} · {r.unit}
                  </td>
                  <td>{r.openingQuantity ?? "Unknown"}</td>
                  <td>{money(r.openingKnownMinor)}</td>
                  <td>{r.quantityChange}</td>
                  <td>{money(r.knownChangeMinor)}</td>
                  <td>{r.quantity ?? "Unknown"}</td>
                  <td>{r.unknownQuantity}</td>
                  <td>{money(r.knownMinor)}</td>
                  <td>{r.valueMinor === null ? "Unknown" : money(r.valueMinor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {pager("page", w.stockPage, w.rowTotal)}
        <p>
          Opening quantity + recorded change = closing quantity when the opening is known. Opening
          known cost + known cost change = closing known cost. Quantities in different stock units
          are not added together.
        </p>
      </section>
      <section className="card padded">
        <h2>Cost exceptions</h2>
        {p.issues.length ? (
          <ul>
            {p.issues.map((i, n) => (
              <li key={n}>
                <Link href={`/inventory/${i.itemId}`}>
                  {i.code} · {i.movementId || i.stockId}
                </Link>{" "}
                · {i.message}
              </li>
            ))}
          </ul>
        ) : (
          <p>No unresolved cost inputs or sequence errors found.</p>
        )}
      </section>
      {!w.saved && w.livePolicy && (
        <section className="card padded">
          <h2>Reviewed cost inputs</h2>
          <p>
            Costs are per whole catalog stock unit in USD, not a total movement value. Zero is an
            explicit known cost. Receipts use their original purchasing cost. Each correction adds a
            version; closed-period source inputs require reopening.
          </p>
          {w.liveEligible.map((e) => (
            <details key={`${e.movementId}:${e.version}`}>
              <summary>
                {e.label.sku} · {e.label.location} · {e.kind} · {e.quantity} {e.label.unit} ·{" "}
                {e.unitCostMinor === null ? "Cost unknown" : money(e.unitCostMinor) + " per unit"} ·
                v{e.version}
              </summary>
              <form
                className="billing-form"
                onChange={() => setDirty(true)}
                onSubmit={(event) => {
                  event.preventDefault();
                  const fd = new FormData(event.currentTarget);
                  start(() =>
                    save("BASIS", {
                      ...reviewed(fd),
                      from: w.from,
                      through: w.through,
                      movementId: e.movementId,
                      version: e.version,
                      unitCost: String(fd.get("unitCost")),
                      previewFingerprint: w.liveFingerprint,
                    }),
                  );
                }}
              >
                <label>
                  Unit cost USD
                  <input
                    name="unitCost"
                    inputMode="decimal"
                    required
                    defaultValue={e.unitCostMinor === null ? "" : moneyInput(e.unitCostMinor)}
                  />
                </label>
                <p>
                  Source {e.movementId} · recorded {e.recordedAt}. This input revalues this source
                  in current calculations; previous captures remain fixed.
                </p>
                {e.basis && (
                  <p>
                    Current cost evidence: {e.basis.reason} · {e.basis.actorName} ·{" "}
                    {e.basis.createdAt}
                  </p>
                )}
                <Review />
                <button disabled={busy}>Save reviewed cost</button>
              </form>
            </details>
          ))}
          {pager("costPage", w.costPage, w.eligibleTotal)}
        </section>
      )}
      <section className="card padded">
        <h2>Recorded cost movements</h2>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Movement / date</th>
                <th>Kind</th>
                <th>Quantity</th>
                <th>Cost moved</th>
                <th>Known cost change</th>
              </tr>
            </thead>
            <tbody>
              {p.events.map((e) => (
                <tr key={e.movementId}>
                  <td>
                    {e.movementId}
                    <br />
                    {e.recordedAt}
                  </td>
                  <td>{e.kind}</td>
                  <td>{e.quantity}</td>
                  <td>{e.valueMinor === null ? "Unknown" : money(e.valueMinor)}</td>
                  <td>{money(e.knownChangeMinor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {pager("eventPage", w.eventPage, w.eventTotal)}
        <p>
          Damage, counts and supplier returns remove carrying costs; they are not patient dispensing
          or evidence of a supplier refund.
        </p>
      </section>
      {!w.saved && w.livePolicy && (
        <section className="card padded">
          <h2>Preserve valuation evidence</h2>
          <button
            className="button secondary"
            disabled={busy}
            onClick={() =>
              start(async () => {
                setError("");
                setPreview(null);
                const r = await valuationPreviewAction({ from: w.from, through: w.through });
                if (r.ok) setPreview(r.preview);
                else setError(r.error);
              })
            }
          >
            Review fresh valuation capture
          </button>
          {preview && (
            <form
              key={preview.fingerprint}
              className="billing-form"
              onChange={() => setDirty(true)}
              onSubmit={(event) => {
                event.preventDefault();
                const fd = new FormData(event.currentTarget);
                start(() =>
                  save("CAPTURE", {
                    ...reviewed(fd),
                    from: w.from,
                    through: w.through,
                    previewFingerprint: preview.fingerprint,
                  }),
                );
              }}
            >
              <p>
                Fresh reviewed evidence: known subtotal {money(preview.totalKnownMinor)} · complete
                value{" "}
                {preview.totalValueMinor === null ? "Unavailable" : money(preview.totalValueMinor)}{" "}
                · {preview.issues.length} retained exceptions. This capture does not close a period
                or post a journal.
              </p>
              <details>
                <summary>Fresh exception evidence</summary>
                <ul>
                  {preview.issues.map((e, n) => (
                    <li key={n}>
                      {e.code} · {e.movementId || e.stockId} · {e.message}
                    </li>
                  ))}
                </ul>
              </details>
              <Review />
              <button disabled={busy}>Save valuation capture</button>
            </form>
          )}
        </section>
      )}
      <section className="card padded">
        <h2>Valuation history</h2>
        {w.history.map((h) => (
          <p key={h.id}>
            <Link href={url({ capture: h.id })}>
              {h.from} through {h.through}
            </Link>{" "}
            · {h.createdAt} · {h.actorName}
            <br />
            {h.reason}
          </p>
        ))}
        {pager("historyPage", w.historyPage, w.historyTotal)}
      </section>
    </>
  );
}
