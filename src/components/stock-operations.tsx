"use client";
import Link from "next/link";
import { useState, useEffect, useRef, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatInTimeZone } from "date-fns-tz";
import { stockOperationAction } from "@/app/inventory-actions";
import type { StockOperationsWorkspace as W } from "@/lib/inventory/operations-service";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
const labels = {
  COUNT: "Cycle count",
  ADJUST: "Stock adjustment",
  DAMAGE: "Damaged stock",
  TRANSFER: "Location transfer",
  RETURN: "Supplier return",
  REVERSAL: "Reverse an operation",
};
export function StockOperations({ w }: { w: W }) {
  const [kind, setKind] = useState<keyof typeof labels>("COUNT"),
    [source, setSource] = useState(w.sourceFingerprint),
    [date, setDate] = useState(w.date),
    [dirty, setDirty] = useState(false),
    [pending, setPending] = useState(false),
    [refreshing, startRefresh] = useTransition(),
    [message, setMessage] = useState("");
  const router = useRouter(),
    retry = useRef({ body: "", key: "" });
  useUnsavedPatientChanges(dirty);
  useEffect(() => {
    if (!dirty) {
      setSource(w.sourceFingerprint);
      setDate(w.date);
    }
  }, [w.sourceFingerprint, w.date, dirty]);
  const stock = w.stocks.find((s) => s.id === w.selectedStock),
    name = (id: string) => w.stocks.find((s) => s.id === id)?.locationName || "Historical location",
    stamp = (v: string) => formatInTimeZone(new Date(v), w.timezone, "MMM d, yyyy h:mm a"),
    href = (page: number) =>
      `/inventory/${w.item.id}/operations?` +
      new URLSearchParams({ stock: w.selectedStock, historyPage: String(page) });
  return (
    <fieldset className="inventory-surface" disabled={pending || refreshing}>
      <div className="billing-stack">
        <form className="card padded work-filters" data-workspace-navigation="true">
          <label>
            Stock location
            <select
              name="stock"
              aria-label="Stock location"
              defaultValue={w.selectedStock}
              required
            >
              {w.stocks.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.locationName}
                  {s.quantity === null ? " · opening not recorded" : ""}
                </option>
              ))}
            </select>
          </label>
          <button className="button secondary">Show stock</button>
        </form>
        <section className="card padded">
          <h2>{stock?.locationName || "No stock location"}</h2>
          <p>
            <strong>
              {stock?.quantity === null || !stock
                ? "Opening balance not recorded"
                : `${stock.quantity.toLocaleString("en-US")} ${w.item.unit} on hand`}
            </strong>
          </p>
          <p>
            Posting date: {w.date} · {w.timezone}. Actions preserve original movements and require a
            fresh review. Quantities use the catalog stock unit.
          </p>
          {!w.item.active && (
            <p className="notice">Reactivate the catalog item before posting changes.</p>
          )}
          {message && (
            <p className="notice" role="status">
              {message}
            </p>
          )}
          {dirty && (source !== w.sourceFingerprint || date !== w.date) && (
            <p role="alert">Stock source changed. Your draft is kept; reload and review again.</p>
          )}
          {stock && stock.quantity !== null && w.item.active && (
            <>
              <label>
                Operation
                <select
                  aria-label="Operation"
                  value={kind}
                  onChange={(e) => {
                    if (dirty && !window.confirm("Discard this unsaved stock draft?")) return;
                    setKind(e.target.value as keyof typeof labels);
                    setDirty(false);
                    setMessage("");
                  }}
                >
                  {Object.entries(labels).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <form
                className="billing-stack"
                key={kind + w.selectedStock}
                onChange={() => setDirty(true)}
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = e.currentTarget,
                    d = new FormData(form),
                    get = (k: string) => String(d.get(k) || "");
                  const input = {
                    kind,
                    itemId: w.item.id,
                    stockId: w.selectedStock,
                    date,
                    sourceFingerprint: source,
                    reason: get("reason"),
                    reference: get("reference"),
                    reviewed: d.has("reviewed"),
                    lotId: kind === "REVERSAL" ? "" : get("lotId"),
                    ...(kind === "COUNT"
                      ? { observed: get("observed") }
                      : kind === "ADJUST"
                        ? {
                            quantity: get("quantity"),
                            direction: get("direction"),
                            relatedMovementId: get("relatedMovementId"),
                          }
                        : kind === "TRANSFER"
                          ? { quantity: get("quantity"), destinationId: get("destinationId") }
                          : kind === "RETURN"
                            ? { quantity: get("quantity"), receiptLineId: get("receiptLineId") }
                            : kind === "REVERSAL"
                              ? { originalId: get("originalId") }
                              : { quantity: get("quantity") }),
                  };
                  const body = JSON.stringify(input);
                  if (retry.current.body !== body)
                    retry.current = { body, key: crypto.randomUUID() };
                  setPending(true);
                  setMessage("");
                  try {
                    const r = await stockOperationAction({
                      ...input,
                      operationKey: retry.current.key,
                    });
                    if (!r.ok) {
                      setMessage(r.error);
                      return;
                    }
                    setDirty(false);
                    form.reset();
                    setMessage("Stock operation recorded.");
                    startRefresh(() => router.refresh());
                  } catch {
                    setMessage("Unable to post. Your draft is kept; retry when connected.");
                  } finally {
                    setPending(false);
                  }
                }}
              >
                <fieldset className="staff-fields">
                  <h3>{labels[kind]}</h3>
                  {kind === "COUNT" ? (
                    <>
                      <label>
                        Observed count
                        <input
                          name="observed"
                          inputMode="numeric"
                          pattern="[0-9]+"
                          required
                          placeholder="Whole stock units, including 0"
                        />
                      </label>
                      <p>
                        The recorded book quantity is {stock.quantity} {w.item.unit}. Posting
                        preserves the observed count and adds only the difference, including a zero
                        difference.
                      </p>
                    </>
                  ) : (
                    kind !== "REVERSAL" && (
                      <label>
                        Stock quantity
                        <input name="quantity" inputMode="numeric" pattern="[0-9]+" required />
                      </label>
                    )
                  )}
                  {kind !== "REVERSAL" && w.lots.length > 0 && (
                    <label>
                      Stock lot affected
                      <select name="lotId" aria-label="Stock lot affected">
                        <option value="">
                          Unassigned · {w.unassigned} {w.item.unit}
                        </option>
                        {w.lots.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.code} · {l.quantity} {w.item.unit} ·{" "}
                            {l.expiresOn || "Expiry unknown"}
                          </option>
                        ))}
                      </select>
                      <small>
                        Count differences affect this bucket; transfers preserve the chosen lot at
                        both locations. Reversals use original lot evidence.
                      </small>
                    </label>
                  )}
                  {kind === "ADJUST" && (
                    <>
                      <label>
                        Adjustment direction
                        <select name="direction" aria-label="Adjustment direction">
                          <option value="ADD">Add stock</option>
                          <option value="REMOVE">Remove stock</option>
                        </select>
                      </label>
                      <label>
                        Related original movement
                        <select name="relatedMovementId" aria-label="Related original movement">
                          <option value="">No single source movement</option>
                          {w.movements.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.kind.replaceAll("_", " ")} · {m.quantity} · {m.effectiveOn} ·{" "}
                              {stamp(m.createdAt)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <p>
                        Use a reasoned delta to correct stock. Original openings and receipts remain
                        unchanged; this does not alter purchase-order received quantities or prices.
                      </p>
                    </>
                  )}
                  {kind === "TRANSFER" && (
                    <>
                      <label>
                        Destination location
                        <select name="destinationId" aria-label="Destination location" required>
                          <option value="">Choose destination</option>
                          {w.stocks
                            .filter((s) => s.id !== stock.id && s.quantity !== null)
                            .map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.locationName} · {s.quantity} {w.item.unit}
                              </option>
                            ))}
                        </select>
                      </label>
                      <p>
                        Confirm the goods have moved. This posts an immediate paired transfer, not
                        an in-transit reservation. Both locations need recorded opening balances.
                      </p>
                    </>
                  )}
                  {kind === "RETURN" && (
                    <>
                      <label>
                        Received delivery
                        <select name="receiptLineId" aria-label="Received delivery" required>
                          <option value="">Choose original delivery</option>
                          {w.receipts
                            .filter((r) => r.eligible > 0)
                            .map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.reference} · {r.date} · {r.eligible} {w.item.unit} eligible for
                                return
                              </option>
                            ))}
                        </select>
                      </label>
                      <p>
                        The source delivery limits the quantity eligible for return across all
                        locations. This reduces stock but does not create a supplier refund, credit
                        or replacement order.
                      </p>
                    </>
                  )}
                  {kind === "DAMAGE" && (
                    <p>
                      Confirm damaged goods have been removed from usable stock. The quantity cannot
                      exceed recorded on-hand stock.
                    </p>
                  )}
                  {kind === "REVERSAL" && (
                    <>
                      <label>
                        Original operation
                        <select name="originalId" aria-label="Original operation" required>
                          <option value="">Choose operation to compensate</option>
                          {w.reversible.map((o) => (
                            <option key={o.id} value={o.id}>
                              {labels[o.kind as keyof typeof labels] || o.kind} · {o.quantity} ·{" "}
                              {stamp(o.createdAt)}
                              {o.reference ? " · " + o.reference : ""} · {o.reason.slice(0, 60)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <p>
                        Creates full compensating movements and retains the original evidence. A
                        transfer reverses both legs; the destination must still hold enough stock.
                        An operation can be reversed once.
                      </p>
                    </>
                  )}
                  <label>
                    {kind === "RETURN" ? "Supplier return reference" : "Stock reference (optional)"}
                    <input
                      name="reference"
                      aria-label={
                        kind === "RETURN"
                          ? "Supplier return reference"
                          : "Stock reference (optional)"
                      }
                      required={kind === "RETURN"}
                      maxLength={60}
                    />
                  </label>
                  <label>
                    Stock source / reason
                    <textarea
                      name="reason"
                      aria-label="Stock source / reason"
                      minLength={3}
                      maxLength={500}
                      required
                    />
                  </label>
                  <small>
                    Keep notes operational. Costs and purchasing document corrections remain
                    separate.
                  </small>
                  <label className="billing-check">
                    <input type="checkbox" name="reviewed" required />I reviewed the item, stock
                    unit, locations and quantity effect
                  </label>
                  <button className="button primary">Post {labels[kind].toLowerCase()}</button>
                </fieldset>
              </form>
            </>
          )}
        </section>
        <section className="card padded">
          <h2>Operation history · {w.historyCount}</h2>
          {w.operations.map((o) => (
            <article className="work-row" key={o.id}>
              <div className="inventory-position">
                <strong>
                  {labels[o.kind as keyof typeof labels] || o.kind} ·{" "}
                  {o.reference || "No reference"}
                  {o.reversedBy ? " · Reversed" : ""}
                </strong>
                <p>{o.reason}</p>
                {o.kind === "COUNT" && (
                  <p>
                    Book {o.bookQuantity} · Observed {o.observed} · Difference {o.quantity}{" "}
                    {w.item.unit}
                  </p>
                )}
                {o.legs.map((l) => (
                  <p key={l.stockId}>
                    {name(l.stockId)}: {l.before} → {l.after} {w.item.unit} (
                    {l.quantity >= 0 ? "+" : ""}
                    {l.quantity})
                  </p>
                ))}
                {o.receipt && (
                  <p>
                    Source delivery: {o.receipt.reference} · {o.receipt.date}
                  </p>
                )}
                {o.relatedMovement && (
                  <p>
                    Correction source: {o.relatedMovement.kind.replaceAll("_", " ")} ·{" "}
                    {o.relatedMovement.quantity} {w.item.unit} ·{" "}
                    {stamp(o.relatedMovement.createdAt)}
                  </p>
                )}
                {o.original && (
                  <p>
                    Compensates {labels[o.original.kind as keyof typeof labels] || o.original.kind}{" "}
                    · {o.original.reference || "No reference"} · {stamp(o.original.createdAt)}.
                    Original history retained.
                  </p>
                )}
                <small>
                  Recorded by {o.actorName} · {stamp(o.createdAt)} · As of {o.effectiveOn}
                </small>
              </div>
            </article>
          ))}
          {!w.operations.length && <p>No operations recorded for this location.</p>}
          <nav className="billing-actions" aria-label="Stock operation history pages">
            <span>
              Page {w.historyPage} · {w.historyCount} records
            </span>
            {w.historyPage > 1 && <Link href={href(w.historyPage - 1)}>Previous</Link>}
            {w.historyPage * 20 < w.historyCount && (
              <Link href={href(w.historyPage + 1)}>Next</Link>
            )}
          </nav>
        </section>
      </div>
    </fieldset>
  );
}
