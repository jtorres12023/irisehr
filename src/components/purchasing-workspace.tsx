"use client";
import Link from "next/link";
import {
  useState,
  useRef,
  useEffect,
  useTransition,
  useContext,
  createContext,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { formatInTimeZone } from "date-fns-tz";
import { purchasingAction } from "@/app/inventory-actions";
import type { PurchasingWorkspace as W } from "@/lib/inventory/purchasing-service";
import type { z } from "zod";
import type { draftLine } from "@/lib/inventory/purchasing-contract";
import { parseMoney, money, MAX_MONEY_MINOR } from "@/lib/billing/contract";
import { parseQuantity } from "@/lib/inventory/contract";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
const Mutation = createContext<{
  execute: (i: Record<string, unknown>) => ReturnType<typeof purchasingAction>;
} | null>(null);
function Provider({ children }: { children: ReactNode }) {
  const router = useRouter(),
    [busy, setBusy] = useState(false),
    [refreshing, startRefresh] = useTransition();
  async function execute(input: Record<string, unknown>) {
    setBusy(true);
    try {
      const r = await purchasingAction(input);
      if (r.ok) startRefresh(() => router.refresh());
      return r;
    } finally {
      setBusy(false);
    }
  }
  return (
    <Mutation.Provider value={{ execute }}>
      <fieldset className="inventory-surface" disabled={busy || refreshing}>
        {children}
      </fieldset>
    </Mutation.Provider>
  );
}
function useSave() {
  const m = useContext(Mutation),
    [message, setMessage] = useState(""),
    [pending, setPending] = useState(false),
    key = useRef({ body: "", key: "" });
  async function save(input: Record<string, unknown>) {
    const body = JSON.stringify(input);
    if (key.current.body !== body) key.current = { body, key: crypto.randomUUID() };
    setPending(true);
    setMessage("");
    try {
      const r = await m!.execute({ ...input, operationKey: key.current.key });
      if (!r.ok) {
        setMessage(r.error);
        return null;
      }
      setMessage("Purchasing saved.");
      return r;
    } catch {
      setMessage("Unable to save. Your draft is kept; retry when connected.");
      return null;
    } finally {
      setPending(false);
    }
  }
  return { save, message, pending };
}
const stamp = (v: string, tz: string) => formatInTimeZone(new Date(v), tz, "MMM d, yyyy h:mm a");
function SupplierEditor({ s }: { s?: W["suppliers"][number] }) {
  const [version, setVersion] = useState(s?.version || 0),
    [dirty, setDirty] = useState(false),
    m = useSave();
  useUnsavedPatientChanges(dirty);
  return (
    <form
      className="billing-stack"
      onChange={() => setDirty(true)}
      onSubmit={async (e) => {
        e.preventDefault();
        const f = e.currentTarget,
          d = new FormData(f),
          get = (k: string) => String(d.get(k) || ""),
          r = await m.save({
            kind: "SUPPLIER",
            ...(s ? { id: s.id } : {}),
            version,
            code: get("code"),
            name: get("name"),
            contact: get("contact"),
            email: get("email"),
            phone: get("phone"),
            address: get("address"),
            notes: get("notes"),
            active: d.has("active"),
            reason: get("reason"),
          });
        if (r) {
          setDirty(false);
          if (s) setVersion(r.version);
          else f.reset();
        }
      }}
    >
      {m.message && (
        <p className="notice" role="status">
          {m.message}
        </p>
      )}
      <fieldset className="staff-fields" disabled={m.pending || (!!s && s.version !== version)}>
        <div className="inventory-form-grid">
          <label>
            Supplier code
            <input name="code" defaultValue={s?.code} required maxLength={60} />
          </label>
          <label>
            Supplier name
            <input name="name" defaultValue={s?.name} required minLength={2} maxLength={120} />
          </label>
          <label>
            Contact person
            <input name="contact" defaultValue={s?.contact} maxLength={100} />
          </label>
          <label>
            Supplier email
            <input name="email" type="email" defaultValue={s?.email} maxLength={254} />
          </label>
          <label>
            Supplier phone
            <input name="phone" defaultValue={s?.phone} maxLength={40} />
          </label>
        </div>
        <label>
          Supplier address
          <textarea name="address" defaultValue={s?.address} maxLength={500} />
        </label>
        <label>
          Supplier notes
          <textarea name="notes" defaultValue={s?.notes} maxLength={1000} />
        </label>
        <label className="billing-check">
          <input type="checkbox" name="active" defaultChecked={s?.active ?? true} />
          Active supplier
        </label>
        <label>
          Supplier change reason
          <textarea
            name="reason"
            aria-label="Supplier change reason"
            required
            minLength={3}
            maxLength={500}
          />
        </label>
        <button className="button primary">Save supplier</button>
      </fieldset>
    </form>
  );
}
function draftTotal(lines: z.infer<typeof draftLine>[]) {
  try {
    const value = lines.reduce(
      (n, l) => n + BigInt(parseQuantity(l.quantity)) * BigInt(parseMoney(l.unitCost)),
      0n,
    );
    if (value > BigInt(MAX_MONEY_MINOR)) return "Total exceeds supported limit";
    return money(Number(value));
  } catch {
    return "Complete valid quantities and costs";
  }
}
function OrderEditor({
  w,
  existing = false,
  onDirty,
}: {
  w: W;
  existing?: boolean;
  onDirty?: (value: boolean) => void;
}) {
  const o = existing ? w.selected : null,
    [lines, setLines] = useState<z.infer<typeof draftLine>[]>(o?.draft || []),
    [location, setLocation] = useState(o?.locationId || w.locations[0]?.id || ""),
    [version, setVersion] = useState(o?.version || 0),
    [dirty, setDirty] = useState(false),
    m = useSave(),
    router = useRouter();
  useUnsavedPatientChanges(dirty);
  useEffect(() => {
    onDirty?.(dirty);
  }, [dirty, onDirty]);
  const options = w.stockOptions.filter((s) => s.locationId === location && s.active),
    edit = (key: string, patch: Partial<z.infer<typeof draftLine>>) => {
      setLines((s) => s.map((l) => (l.key === key ? { ...l, ...patch } : l)));
      setDirty(true);
    };
  return (
    <div className="billing-stack">
      {m.message && (
        <p className="notice" role="status">
          {m.message}
        </p>
      )}
      {o && o.version !== version && (
        <p role="alert">Order changed. Reload to reconcile; your draft is kept.</p>
      )}
      <form
        className="billing-stack"
        onChange={() => setDirty(true)}
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget,
            d = new FormData(form),
            r = await m.save({
              kind: "ORDER",
              ...(o ? { id: o.id } : {}),
              version,
              reference: String(d.get("reference")),
              supplierId: String(d.get("supplierId")),
              locationId: location,
              lines,
              reason: String(d.get("reason")),
            });
          if (r) {
            setDirty(false);
            if (o) setVersion(r.version);
            else {
              setVersion(0);
              setLines([]);
              form.reset();
              const creator = form.closest("details");
              if (creator) creator.open = false;
              router.push(`/inventory/purchasing?order=${r.orderId}`);
            }
          }
        }}
      >
        <fieldset className="staff-fields" disabled={m.pending || (!!o && o.version !== version)}>
          <div className="inventory-form-grid">
            <label>
              Purchase order reference
              <input name="reference" defaultValue={o?.reference} required maxLength={60} />
            </label>
            <label>
              Order supplier
              <select
                name="supplierId"
                aria-label="Order supplier"
                defaultValue={o?.supplierId || ""}
                required
              >
                <option value="">Choose supplier</option>
                {w.supplierOptions
                  .filter((s) => s.active || s.id === o?.supplierId)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                      {!s.active ? " · inactive" : ""}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Receiving location
              <select
                aria-label="Receiving location"
                value={location}
                onChange={(e) => {
                  setLocation(e.target.value);
                  setDirty(true);
                }}
                required
              >
                <option value="">Choose location</option>
                {w.locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p>
            One line per tracked stock item. Quantities use the catalog stock unit. Costs are USD
            per stock unit, with no implied tax, freight or currency conversion.
          </p>
          {lines.map((l) => {
            const s = w.stockOptions.find((s) => s.id === l.stockId);
            return (
              <article className="work-row" key={l.key}>
                <div className="inventory-position">
                  <strong>
                    {s?.sku} · {s?.name} · {s?.unit}
                  </strong>
                  <div className="inventory-form-grid">
                    <label>
                      Order quantity
                      <input
                        aria-label={`Order quantity ${s?.sku}`}
                        inputMode="numeric"
                        value={l.quantity}
                        onChange={(e) => edit(l.key, { quantity: e.target.value })}
                        required
                      />
                    </label>
                    <label>
                      Order unit cost (USD)
                      <input
                        aria-label={`Order unit cost ${s?.sku}`}
                        inputMode="decimal"
                        value={l.unitCost}
                        onChange={(e) => edit(l.key, { unitCost: e.target.value })}
                        required
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() => {
                      setLines((s) => s.filter((x) => x.key !== l.key));
                      setDirty(true);
                    }}
                  >
                    Remove order line
                  </button>
                </div>
              </article>
            );
          })}
          <p>
            <strong>Order total: {draftTotal(lines)}</strong>
          </p>
          <label>
            Order change reason
            <textarea
              name="reason"
              aria-label="Order change reason"
              required
              minLength={3}
              maxLength={500}
            />
          </label>
          <button className="button primary" disabled={!lines.length}>
            Save draft purchase order
          </button>
        </fieldset>
      </form>
      <details>
        <summary>Add order line</summary>
        <form
          className="staff-fields"
          onSubmit={(e) => {
            e.preventDefault();
            const f = e.currentTarget,
              d = new FormData(f);
            setLines((s) => [
              ...s,
              {
                key: crypto.randomUUID(),
                stockId: String(d.get("stockId")),
                quantity: String(d.get("quantity")),
                unitCost: String(d.get("unitCost")),
              },
            ]);
            setDirty(true);
            f.reset();
          }}
        >
          <label>
            Order stock item
            <select name="stockId" aria-label="Order stock item" required>
              <option value="">Choose tracked item</option>
              {options
                .filter((s) => !lines.some((l) => l.stockId === s.id))
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.sku} · {s.name} · {s.unit}
                  </option>
                ))}
            </select>
          </label>
          <div className="inventory-form-grid">
            <label>
              Line quantity
              <input
                name="quantity"
                aria-label="Line quantity"
                inputMode="numeric"
                pattern="[0-9]+"
                defaultValue="1"
                required
              />
            </label>
            <label>
              Line unit cost (USD)
              <input
                name="unitCost"
                aria-label="Line unit cost (USD)"
                inputMode="decimal"
                required
                placeholder="0.00"
              />
            </label>
          </div>
          <button
            className="button secondary"
            disabled={lines.length >= 50 || (!!o && version !== o.version)}
          >
            Add to purchase order
          </button>
        </form>
      </details>
    </div>
  );
}
function ReviewedForm({
  w,
  title,
  build,
  children,
  blocked = false,
}: {
  blocked?: boolean;
  w: W;
  title: string;
  build: (d: FormData) => Record<string, unknown>;
  children: ReactNode;
}) {
  const o = w.selected!,
    [version, setVersion] = useState(o.version),
    [source, setSource] = useState(o.sourceFingerprint),
    [dirty, setDirty] = useState(false),
    m = useSave();
  useUnsavedPatientChanges(dirty);
  useEffect(() => {
    if (!dirty) {
      setVersion(o.version);
      setSource(o.sourceFingerprint);
    }
  }, [o.version, o.sourceFingerprint, dirty]);
  return (
    <form
      className="billing-stack"
      onChange={() => setDirty(true)}
      onSubmit={async (e) => {
        e.preventDefault();
        const f = e.currentTarget,
          d = new FormData(f),
          r = await m.save({
            ...build(d),
            orderId: o.id,
            version,
            sourceFingerprint: source,
            reviewed: d.has("reviewed"),
            reason: String(d.get("reason")),
          });
        if (r) {
          setDirty(false);
          f.reset();
        }
      }}
    >
      {blocked && <p className="notice">Save draft changes before reviewing activation.</p>}
      {m.message && (
        <p className="notice" role="status">
          {m.message}
        </p>
      )}
      {dirty && (o.version !== version || source !== o.sourceFingerprint) && (
        <p role="alert">Order or source changed. Your draft is kept; reload to review again.</p>
      )}
      <fieldset className="staff-fields" disabled={m.pending || blocked}>
        {children}
        <label>
          Review reason
          <textarea
            name="reason"
            aria-label={`${title} reason`}
            required
            minLength={3}
            maxLength={500}
          />
        </label>
        <label className="billing-check">
          <input type="checkbox" name="reviewed" required />I reviewed the order, quantities, stock
          units and costs
        </label>
        <button className="button primary">{title}</button>
      </fieldset>
    </form>
  );
}
function Receive({ w }: { w: W }) {
  const o = w.selected!,
    [selected, setSelected] = useState<Record<string, boolean>>({});
  return (
    <ReviewedForm
      w={w}
      title="Post delivery receipt"
      build={(d) => ({
        kind: "RECEIVE",
        reference: String(d.get("reference")),
        receivedOn: String(d.get("receivedOn")),
        costChangesAcknowledged: d.has("costAck"),
        lines: o.lines
          .filter((l) => selected[l.id])
          .map((l) => ({
            orderLineId: l.id,
            quantity: String(d.get("quantity-" + l.id)),
            unitCost: String(d.get("cost-" + l.id)),
          })),
      })}
    >
      <label>
        Supplier delivery reference
        <input name="reference" aria-label="Supplier delivery reference" required maxLength={60} />
      </label>
      <p>
        Use a unique packing-slip or delivery reference for this supplier. Reusing it cannot add
        stock twice. A receipt covers one purchase order.
      </p>
      <label>
        Delivery date
        <input type="date" name="receivedOn" defaultValue={w.today} max={w.today} required />
      </label>
      {o.lines
        .filter((l) => l.outstanding > 0)
        .map((l) => (
          <div key={l.id} className="planner-shift">
            <label className="billing-check">
              <input
                type="checkbox"
                checked={!!selected[l.id]}
                onChange={(e) => setSelected((s) => ({ ...s, [l.id]: e.target.checked }))}
              />
              <strong>
                {l.sku} · {l.name}
              </strong>
            </label>
            <p>
              Outstanding: {l.outstanding} {l.unit} · Order unit cost: {money(l.unitCostMinor)}
              {!l.openingRecorded ? " · Opening balance required before receiving" : ""}
            </p>
            <fieldset className="staff-fields" disabled={!selected[l.id]}>
              <div className="inventory-form-grid">
                <label>
                  Received quantity
                  <input
                    name={"quantity-" + l.id}
                    aria-label={`Received quantity ${l.sku}`}
                    defaultValue={l.outstanding}
                    inputMode="numeric"
                    required
                  />
                </label>
                <label>
                  Actual unit cost (USD)
                  <input
                    name={"cost-" + l.id}
                    aria-label={`Actual unit cost ${l.sku}`}
                    defaultValue={l.unitCost}
                    inputMode="decimal"
                    required
                  />
                </label>
              </div>
            </fieldset>
          </div>
        ))}
      <label className="billing-check">
        <input type="checkbox" name="costAck" />I acknowledge actual unit costs that differ from the
        order
      </label>
      <p className="muted">
        Posting adds immutable stock movements. It does not record a supplier payment or send an
        order. Corrections and supplier returns remain separate workflows.
      </p>
    </ReviewedForm>
  );
}
export function PurchasingWorkspace({ w }: { w: W }) {
  const [draftDirty, setDraftDirty] = useState(false);
  useEffect(() => {
    setDraftDirty(false);
  }, [w.selected?.id, w.selected?.state]);
  const href = (patch: Record<string, string>) =>
      "/inventory/purchasing?" +
      new URLSearchParams({
        q: w.search,
        orderQ: w.orderQ,
        state: w.state,
        inactive: w.includeInactive ? "yes" : "",
        ...(w.selected ? { order: w.selected.id } : {}),
        ...(w.selectedSupplier ? { supplier: w.selectedSupplier } : {}),
        ...patch,
      }),
    pages = (label: string, p: number, count: number, key: string) => (
      <nav className="billing-actions" aria-label={label}>
        <span>
          Page {p} · {count} records
        </span>
        {p > 1 && <Link href={href({ [key]: String(p - 1) })}>Previous</Link>}
        {p * 20 < count && <Link href={href({ [key]: String(p + 1) })}>Next</Link>}
      </nav>
    ),
    o = w.selected;
  return (
    <Provider>
      <div className="billing-stack">
        <section className="card padded">
          <h2>Purchase orders · {w.orderCount}</h2>
          <form className="work-filters" data-workspace-navigation="true">
            <label>
              Order reference search
              <input name="orderQ" defaultValue={w.orderQ} maxLength={100} />
            </label>
            <label>
              Order status
              <select name="state" aria-label="Order status" defaultValue={w.state}>
                <option value="">All states</option>
                {["DRAFT", "OPEN", "RECEIVED", "CANCELLED", "CLOSED"].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <button className="button secondary">Find purchase orders</button>
          </form>
          {w.orders.map((p) => (
            <article className="work-row" key={p.id}>
              <div>
                <Link
                  href={href({ order: p.id, supplier: "", receiptPage: "1", historyPage: "1" })}
                >
                  <strong>{p.reference}</strong>
                </Link>
                <p>
                  {p.state} · {w.supplierOptions.find((s) => s.id === p.supplierId)?.name} ·{" "}
                  {w.locations.find((l) => l.id === p.locationId)?.name}
                </p>
                <small>
                  Updated by {p.actorName} · {stamp(p.updatedAt, w.timezone)}
                </small>
              </div>
            </article>
          ))}
          {!w.orders.length && <p>No purchase orders match.</p>}
          {pages("Purchase order pages", w.orderPage, w.orderCount, "orderPage")}
          <details>
            <summary>New purchase order</summary>
            <OrderEditor w={w} />
          </details>
        </section>
        {o && (
          <section className="card padded">
            <h2>
              {o.reference} · {o.state}
            </h2>
            <p>
              {o.supplierName} · {o.locationName}
            </p>
            {o.issuedSummary && (
              <p>
                Original activated terms: {o.issuedSummary.supplierName} ·{" "}
                {o.issuedSummary.locationName} · {money(o.issuedSummary.totalMinor)} ·{" "}
                {stamp(o.issuedSummary.issuedAt, w.timezone)}
              </p>
            )}
            {o.state === "DRAFT" ? (
              <OrderEditor w={w} existing key={o.id} onDirty={setDraftDirty} />
            ) : (
              <>
                <p>
                  Activated orders retain their original terms. Outstanding on closed/cancelled
                  orders is not active on-order stock.
                </p>
                {o.lines.map((l) => (
                  <article className="work-row" key={l.id}>
                    <div>
                      <strong>
                        {l.sku} · {l.name}
                      </strong>
                      <p>
                        Ordered {l.ordered} · Received {l.received} · Unreceived {l.outstanding}{" "}
                        {l.unit}
                      </p>
                      <p>
                        Unit cost {money(l.unitCostMinor)} · Ordered line total{" "}
                        {money(l.ordered * l.unitCostMinor)}
                      </p>
                      <Link href={`/inventory/${l.itemId}`}>View stock ledger</Link>
                    </div>
                  </article>
                ))}
              </>
            )}
            {o.state === "DRAFT" && (
              <details>
                <summary>Review and activate order</summary>
                <ReviewedForm
                  w={w}
                  title="Activate purchase order"
                  blocked={draftDirty}
                  build={() => ({
                    kind: "ORDER_STATE",
                    action: "ISSUE",
                    remainderAcknowledged: false,
                  })}
                >
                  <p>
                    Activating locks SKU/unit and order terms, and records outstanding quantities.
                    No supplier message or external order is sent.
                  </p>
                </ReviewedForm>
              </details>
            )}
            {o.state === "OPEN" && (
              <details>
                <summary>Receive delivery</summary>
                <Receive w={w} key={o.id} />
              </details>
            )}
            {["DRAFT", "OPEN"].includes(o.state) && o.lines.every((l) => l.received === 0) && (
              <details>
                <summary>Cancel purchase order</summary>
                <ReviewedForm
                  w={w}
                  title="Cancel unreceived order"
                  build={() => ({
                    kind: "ORDER_STATE",
                    action: "CANCEL",
                    remainderAcknowledged: false,
                  })}
                >
                  <p>Cancellation keeps the order and its source history.</p>
                </ReviewedForm>
              </details>
            )}
            {o.state === "OPEN" && o.lines.some((l) => l.received > 0) && (
              <details>
                <summary>Close unreceived remainder</summary>
                <ReviewedForm
                  w={w}
                  title="Close order remainder"
                  build={(d) => ({
                    kind: "ORDER_STATE",
                    action: "CLOSE",
                    remainderAcknowledged: d.has("remainder"),
                  })}
                >
                  <label className="billing-check">
                    <input type="checkbox" name="remainder" required />I acknowledge the remaining
                    units will no longer be on order
                  </label>
                </ReviewedForm>
              </details>
            )}
          </section>
        )}
        {o && (
          <section className="card padded">
            <h2>Delivery receipts · {w.receiptCount}</h2>
            {w.receipts.map((r) => (
              <article className="work-row" key={r.id}>
                <div>
                  <strong>
                    {r.reference} · {r.receivedOn}
                  </strong>
                  {r.lines.map((l) => (
                    <p key={l.id}>
                      {l.sku} · {l.name} · {l.quantity} {l.stockUnit} at {money(l.unitCostMinor)}
                    </p>
                  ))}
                  <p>
                    Receipt total {money(r.totalMinor)} · {r.reason}
                  </p>
                  <small>
                    Recorded by {r.actorName} · {stamp(r.createdAt, w.timezone)}
                  </small>
                </div>
              </article>
            ))}
            {!w.receipts.length && <p>No deliveries recorded.</p>}
            {pages("Delivery receipt pages", w.receiptPage, w.receiptCount, "receiptPage")}
          </section>
        )}
        <section className="card padded">
          <h2>Suppliers · {w.supplierCount}</h2>
          <form className="work-filters" data-workspace-navigation="true">
            <label>
              Supplier search
              <input name="q" defaultValue={w.search} maxLength={100} />
            </label>
            <label className="billing-check">
              <input
                type="checkbox"
                name="inactive"
                value="yes"
                defaultChecked={w.includeInactive}
              />
              Include inactive suppliers
            </label>
            <button className="button secondary">Find suppliers</button>
          </form>
          {w.suppliers.map((s) => (
            <details key={s.id}>
              <summary>
                {s.code} · {s.name}
                {!s.active ? " · inactive" : ""}
              </summary>
              <small>
                Updated by {s.actorName} · {stamp(s.updatedAt, w.timezone)}
              </small>
              <SupplierEditor s={s} />
              <p>
                <Link href={href({ supplier: s.id, historyPage: "1" })}>
                  Supplier change history
                </Link>
              </p>
            </details>
          ))}
          {pages("Supplier pages", w.supplierPage, w.supplierCount, "supplierPage")}
          <details>
            <summary>Add supplier</summary>
            <SupplierEditor />
          </details>
        </section>
        {(o || w.selectedSupplier) && (
          <section className="card padded">
            <h2>Purchasing change history</h2>
            {w.history.map((e) => (
              <article className="work-row" key={e.id}>
                <div>
                  <strong>
                    {e.kind.replaceAll("_", " ")} · {e.actorName}
                  </strong>
                  <p>
                    {stamp(e.createdAt, w.timezone)} · {e.reason}
                  </p>
                </div>
              </article>
            ))}
            {pages("Purchasing history pages", w.historyPage, w.historyCount, "historyPage")}
          </section>
        )}
      </div>
    </Provider>
  );
}
