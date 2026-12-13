"use client";
import Link from "next/link";
import {
  useState,
  useEffect,
  useRef,
  useTransition,
  useContext,
  createContext,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { formatInTimeZone } from "date-fns-tz";
import type {
  InventoryWorkspace as Catalog,
  InventoryDetail as Detail,
} from "@/lib/inventory/service";
import { categories, categoryLabels } from "@/lib/inventory/contract";
import { inventoryAction } from "@/app/inventory-actions";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
const Mutation = createContext<{
  execute: (input: Record<string, unknown>) => ReturnType<typeof inventoryAction>;
} | null>(null);
function MutationProvider({ children }: { children: ReactNode }) {
  const router = useRouter(),
    [busy, setBusy] = useState(false),
    [refreshing, startRefresh] = useTransition();
  async function execute(input: Record<string, unknown>) {
    setBusy(true);
    try {
      const r = await inventoryAction(input);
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
  const mutation = useContext(Mutation),
    [message, setMessage] = useState(""),
    [pending, setPending] = useState(false),
    key = useRef({ body: "", key: "" });
  async function save(input: Record<string, unknown>) {
    const body = JSON.stringify(input);
    if (key.current.body !== body) key.current = { body, key: crypto.randomUUID() };
    setPending(true);
    setMessage("");
    try {
      const r = await mutation!.execute({ ...input, operationKey: key.current.key });
      if (!r.ok) {
        setMessage(r.error);
        return null;
      }
      setMessage("Inventory saved.");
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
const labelCategory = (c: string) => categoryLabels[c as keyof typeof categoryLabels] || c;
function ItemEditor({ item, unitLocked = false }: { item?: Detail["item"]; unitLocked?: boolean }) {
  const [version, setVersion] = useState(item?.version || 0),
    [sku, setSku] = useState(item?.sku || ""),
    [unit, setUnit] = useState(item?.stockUnit || ""),
    [dirty, setDirty] = useState(false),
    m = useSave(),
    router = useRouter();
  useUnsavedPatientChanges(dirty);
  return (
    <form
      className="billing-stack"
      onChange={() => setDirty(true)}
      onSubmit={async (e) => {
        e.preventDefault();
        const d = new FormData(e.currentTarget),
          get = (k: string) => String(d.get(k) || ""),
          r = await m.save({
            kind: "ITEM",
            ...(item ? { id: item.id } : {}),
            version,
            reason: get("reason"),
            item: {
              sku,
              stockUnit: unit,
              name: get("name"),
              category: get("category"),
              manufacturer: get("manufacturer"),
              model: get("model"),
              variant: get("variant"),
              notes: get("notes"),
              active: d.has("active"),
            },
          });
        if (r) {
          setDirty(false);
          setVersion(r.version);
          if (!item) router.push(`/inventory/${r.itemId}`);
        }
      }}
    >
      {m.message && (
        <p role="status" className="notice">
          {m.message}
        </p>
      )}
      {item && version !== item.version && (
        <p role="alert">This item changed. Reload to reconcile it; your draft is kept.</p>
      )}
      <fieldset
        className="staff-fields"
        disabled={m.pending || (!!item && version !== item.version)}
      >
        <div className="inventory-form-grid">
          <label>
            SKU
            <input
              name="sku"
              value={sku}
              onChange={(e) => setSku(e.target.value)}
              required
              maxLength={60}
              disabled={unitLocked}
              autoCapitalize="characters"
            />
          </label>
          <label>
            Item name
            <input name="name" defaultValue={item?.name} required minLength={2} maxLength={120} />
          </label>
          <label>
            Category
            <select name="category" aria-label="Category" defaultValue={item?.category || "FRAMES"}>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {categoryLabels[c]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Stock unit
            <input
              name="stockUnit"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              required
              maxLength={40}
              placeholder="frame, box of 6 lenses, bottle"
              disabled={unitLocked}
            />
          </label>
          <label>
            Manufacturer
            <input name="manufacturer" defaultValue={item?.manufacturer} maxLength={100} />
          </label>
          <label>
            Model
            <input name="model" defaultValue={item?.model} maxLength={100} />
          </label>
          <label>
            Variant
            <input
              name="variant"
              defaultValue={item?.variant}
              maxLength={160}
              placeholder="Colour, size or lens parameters for this SKU"
            />
          </label>
        </div>
        <p className="muted">
          Use one SKU per variant and one explicit countable stock unit. SKU and unit become fixed
          after the first movement, including a zero opening.
        </p>
        <label>
          Catalog notes
          <textarea name="notes" defaultValue={item?.notes} maxLength={1000} />
        </label>
        <label className="billing-check">
          <input name="active" type="checkbox" defaultChecked={item?.active ?? true} />
          Active catalog item
        </label>
        <label>
          Reason for catalog change
          <textarea
            name="reason"
            aria-label="Reason for catalog change"
            minLength={3}
            maxLength={500}
            required
          />
        </label>
        <button className="button primary">
          {item ? "Save catalog item" : "Create inventory item"}
        </button>
      </fieldset>
    </form>
  );
}
export function InventoryCatalog({ w }: { w: Catalog }) {
  const f = w.filters,
    href = (page: number) =>
      "/inventory?" +
      new URLSearchParams({
        ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k, String(v)])),
        page: String(page),
      });
  return (
    <MutationProvider>
      <div className="billing-stack">
        <form className="card padded work-filters" data-workspace-navigation="true">
          <label>
            Find inventory
            <input
              name="q"
              defaultValue={f.q}
              maxLength={100}
              placeholder="SKU, name, manufacturer or variant"
            />
          </label>
          <label>
            Category
            <select name="category" aria-label="Catalog category" defaultValue={f.category}>
              <option value="">All categories</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {categoryLabels[c]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Location
            <select name="location" aria-label="Catalog location" defaultValue={f.location}>
              <option value="">All locations</option>
              {w.locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <label className="billing-check">
            <input
              name="inactive"
              type="checkbox"
              value="yes"
              defaultChecked={f.inactive === "yes"}
            />
            Include inactive items
          </label>
          <button className="button secondary">Search inventory</button>
          <Link href="/inventory">Clear filters</Link>
        </form>
        <section className="card padded">
          <div className="billing-row">
            <h2>Catalog · {w.count}</h2>
            {w.manager && (
              <div className="billing-actions">
                <Link href="/inventory/purchasing">Purchasing & receiving</Link>
                <a href="#new-inventory-item">Add item</a>
              </div>
            )}
          </div>
          <p className="muted">
            Counts are whole stock units from recorded ledger movements. Unrecorded opening balances
            remain unknown.
          </p>
          {!w.items.length && (
            <p>
              No items match.{" "}
              {w.manager
                ? "Add a catalog item to begin."
                : "An administrator can add inventory items."}
            </p>
          )}
          {w.items.map((i) => (
            <article className="work-row" key={i.id}>
              <div>
                <Link href={`/inventory/${i.id}`}>
                  <strong>{i.name}</strong>
                </Link>
                <p>
                  {i.sku} · {labelCategory(i.category)}
                  {!i.active ? " · Inactive" : ""}
                </p>
                <small>{[i.manufacturer, i.model, i.variant].filter(Boolean).join(" · ")}</small>
              </div>
              <div>
                <strong>
                  {i.quantity === null
                    ? "Opening balance not recorded"
                    : `${i.unknownCount ? "Known: " : ""}${i.quantity.toLocaleString("en-US")} ${i.stockUnit}`}
                </strong>
                {i.quantity !== null && (
                  <p>
                    Reserved: {i.reserved} · Available: {i.available}
                  </p>
                )}
                <p>
                  {i.locationCount} tracked {i.locationCount === 1 ? "location" : "locations"}
                  {i.unknownCount ? ` · ${i.unknownCount} need opening balances` : ""}
                </p>
              </div>
            </article>
          ))}
          <nav className="billing-actions" aria-label="Inventory catalog pages">
            <span>
              Page {f.page} · {w.count} items
            </span>
            {f.page > 1 && <Link href={href(f.page - 1)}>Previous</Link>}
            {f.page * 20 < w.count && <Link href={href(f.page + 1)}>Next</Link>}
          </nav>
        </section>
        {w.manager && (
          <section className="card padded" id="new-inventory-item">
            <h2>New inventory item</h2>
            <ItemEditor />
          </section>
        )}
      </div>
    </MutationProvider>
  );
}
function LocationEditor({ w }: { w: Detail }) {
  const m = useSave(),
    [version, setVersion] = useState(w.item.version),
    [dirty, setDirty] = useState(false);
  useUnsavedPatientChanges(dirty);
  useEffect(() => {
    if (!dirty) setVersion(w.item.version);
  }, [w.item.version, dirty]);
  return (
    <form
      className="billing-stack"
      onChange={() => setDirty(true)}
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget,
          d = new FormData(form),
          r = await m.save({
            kind: "LOCATION",
            itemId: w.item.id,
            itemVersion: version,
            locationId: String(d.get("locationId")),
            reason: String(d.get("reason")),
          });
        if (r) {
          setDirty(false);
          form.reset();
        }
      }}
    >
      {m.message && (
        <p className="notice" role="status">
          {m.message}
        </p>
      )}
      <fieldset className="staff-fields" disabled={m.pending}>
        <label>
          Track at location
          <select name="locationId" aria-label="Track at location" required>
            <option value="">Choose a location</option>
            {w.availableLocations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Location setup reason
          <textarea
            name="reason"
            aria-label="Location setup reason"
            required
            minLength={3}
            maxLength={500}
          />
        </label>
        <button className="button secondary">Track item at location</button>
      </fieldset>
    </form>
  );
}
function OpeningEditor({ w, s }: { w: Detail; s: Detail["stocks"][number] }) {
  const m = useSave(),
    [version, setVersion] = useState(s.version),
    [itemVersion, setItemVersion] = useState(w.item.version),
    [dirty, setDirty] = useState(false);
  useUnsavedPatientChanges(dirty);
  useEffect(() => {
    if (!dirty) {
      setVersion(s.version);
      setItemVersion(w.item.version);
    }
  }, [s.version, w.item.version, dirty]);
  return (
    <form
      className="billing-stack"
      onChange={() => setDirty(true)}
      onSubmit={async (e) => {
        e.preventDefault();
        const d = new FormData(e.currentTarget),
          r = await m.save({
            kind: "OPENING",
            itemId: w.item.id,
            itemVersion,
            stockId: s.id,
            stockVersion: version,
            quantity: String(d.get("quantity")),
            effectiveOn: String(d.get("effectiveOn")),
            reviewed: d.has("reviewed"),
            reason: String(d.get("reason")),
          });
        if (r) setDirty(false);
      }}
    >
      {m.message && (
        <p className="notice" role="status">
          {m.message}
        </p>
      )}
      <fieldset className="staff-fields" disabled={m.pending}>
        <label>
          Opening quantity
          <input
            name="quantity"
            inputMode="numeric"
            pattern="[0-9]+"
            required
            placeholder="Whole stock units, including 0"
          />
        </label>
        <p>
          Counted unit: <strong>{w.item.stockUnit}</strong>. A zero opening explicitly records no
          stock; it is different from an unrecorded opening.
        </p>
        <label>
          Opening as-of date
          <input name="effectiveOn" type="date" defaultValue={w.today} max={w.today} required />
        </label>
        <label>
          Opening source / reason
          <textarea
            name="reason"
            aria-label="Opening source / reason"
            minLength={3}
            maxLength={500}
            required
          />
        </label>
        <label className="billing-check">
          <input name="reviewed" type="checkbox" required />I reviewed the item, unit, location and
          opening quantity
        </label>
        <p className="muted">
          Posting creates an immutable opening entry. Corrections require the later adjustment
          workflow.
        </p>
        <button className="button primary">Record opening balance</button>
      </fieldset>
    </form>
  );
}
export function InventoryItemDetail({ w }: { w: Detail }) {
  const f = w.filters,
    stamp = (v: string) => formatInTimeZone(new Date(v), w.timezone, "MMM d, yyyy h:mm a"),
    href = (key: string, page: number) =>
      `/inventory/${w.item.id}?` +
      new URLSearchParams({
        stockPage: String(f.stockPage),
        movementPage: String(f.movementPage),
        historyPage: String(f.historyPage),
        [key]: String(page),
      }),
    pages = (label: string, key: "stockPage" | "movementPage" | "historyPage", count: number) => (
      <nav className="billing-actions" aria-label={label}>
        <span>
          Page {f[key]} · {count} records
        </span>
        {f[key] > 1 && <Link href={href(key, f[key] - 1)}>Previous</Link>}
        {f[key] * 20 < count && <Link href={href(key, f[key] + 1)}>Next</Link>}
      </nav>
    );
  return (
    <MutationProvider>
      <div className="billing-stack">
        <section className="card padded">
          <div className="billing-row">
            <h2>{w.item.sku}</h2>
            <strong>{w.item.active ? "Active" : "Inactive"}</strong>
          </div>
          <p>
            {labelCategory(w.item.category)} · Counted as <strong>{w.item.stockUnit}</strong>
          </p>
          <p>{[w.item.manufacturer, w.item.model, w.item.variant].filter(Boolean).join(" · ")}</p>
          {w.item.notes && <p className="preserve">{w.item.notes}</p>}
          <small>
            Catalog updated by {w.item.actorName} · {stamp(w.item.updatedAt)}
          </small>
          {w.manager && (
            <details>
              <summary>Edit catalog item</summary>
              <ItemEditor item={w.item} unitLocked={w.unitLocked} />
            </details>
          )}
        </section>
        <section className="card padded">
          <div className="billing-row">
            <h2>Stock by location</h2>
            {w.manager && (
              <Link href={`/inventory/${w.item.id}/operations`} className="button secondary">
                Counts & stock operations
              </Link>
            )}
          </div>
          <p className="muted">
            On-hand counts derive from the stock ledger. Ordered is cumulative activated order
            quantity; on order includes only open remainders. Receiving adds stock without recording
            supplier payment.
          </p>
          {!w.stocks.length && (
            <p>No locations are tracking this item. Stock quantity is unknown.</p>
          )}
          {w.stocks.map((s) => (
            <article className="work-row" key={s.id}>
              <div className="inventory-position">
                <h3>{w.locations.find((l) => l.id === s.locationId)?.name}</h3>
                <p>
                  <strong>
                    {s.quantity === null
                      ? "Opening balance not recorded"
                      : `${s.quantity.toLocaleString("en-US")} ${w.item.stockUnit}`}
                  </strong>
                </p>
                {s.quantity !== null && (
                  <p>
                    Reserved: {s.reserved} · Available: {s.available}
                  </p>
                )}
                <p>
                  Ordered: {s.purchasing.ordered.toLocaleString("en-US")} · Received:{" "}
                  {s.purchasing.received.toLocaleString("en-US")} · On order:{" "}
                  {s.purchasing.outstanding.toLocaleString("en-US")} {w.item.stockUnit}
                </p>
                <Link
                  href={`/inventory/reporting?stock=${s.id}&q=${encodeURIComponent(w.item.sku)}#manage-stock`}
                >
                  Reorder policy, lots & reconciliation
                </Link>
                {s.returned > 0 && (
                  <p>
                    Returned: {s.returned.toLocaleString("en-US")} {w.item.stockUnit} ·
                    delivered-order history retained
                  </p>
                )}
                <small>
                  {s.quantity === null ? "Tracking added" : "Stock last updated"} by {s.actorName} ·{" "}
                  {stamp(s.updatedAt)}
                </small>
                {s.quantity === null && w.manager && w.item.active && (
                  <details>
                    <summary>Record opening balance</summary>
                    <OpeningEditor w={w} s={s} />
                  </details>
                )}
              </div>
            </article>
          ))}
          {pages("Stock location pages", "stockPage", w.stockCount)}
          {w.manager && w.item.active && w.availableLocations.length > 0 && (
            <details>
              <summary>Add stock location</summary>
              <LocationEditor w={w} />
            </details>
          )}
        </section>
        <section className="card padded">
          <h2>Stock ledger · {w.movementCount}</h2>
          <p className="muted">
            Quantities derive from preserved movements. Each entry retains its original item, unit,
            location, source and actor.
          </p>
          {!w.movements.length && <p>No stock movements recorded.</p>}
          {w.movements.map((m) => (
            <article className="work-row" key={m.id}>
              <div>
                <strong>
                  {(
                    {
                      OPENING: "Opening",
                      RECEIPT: "Receipt",
                      COUNT: "Cycle count",
                      ADJUST: "Adjustment",
                      DAMAGE: "Damage",
                      TRANSFER_OUT: "Transfer out",
                      TRANSFER_IN: "Transfer in",
                      RETURN: "Supplier return",
                      REVERSAL: "Reversal",
                    } as Record<string, string>
                  )[m.kind] || m.kind}{" "}
                  · {m.quantity.toLocaleString("en-US")} {m.stockUnit}
                </strong>
                <p>
                  {m.sku} · {m.name} · {m.locationName}
                </p>
                <p>
                  As of {m.effectiveOn} · {m.reason}
                </p>
                <small>
                  Recorded by {m.actorName} · {stamp(m.createdAt)}
                </small>
              </div>
            </article>
          ))}
          {pages("Stock ledger pages", "movementPage", w.movementCount)}
        </section>
        <section className="card padded">
          <h2>Inventory change history · {w.eventCount}</h2>
          {w.events.map((e) => (
            <details key={e.id}>
              <summary>
                {e.kind === "ITEM"
                  ? "Catalog change"
                  : e.kind === "LOCATION"
                    ? "Location tracking"
                    : e.kind === "RECEIPT"
                      ? "Purchase receipt"
                      : e.kind === "POLICY"
                        ? "Reorder policy"
                        : e.kind === "OPENING"
                          ? "Opening recorded"
                          : "Stock operation"}{" "}
                · {e.actorName} · {stamp(e.createdAt)}
              </summary>
              <p>{e.reason}</p>
              <dl>
                {e.changes.map((c) => (
                  <div key={c.label}>
                    <dt>{c.label}</dt>
                    <dd>
                      {c.before} → {c.after}
                    </dd>
                  </div>
                ))}
              </dl>
            </details>
          ))}
          {pages("Inventory history pages", "historyPage", w.eventCount)}
        </section>
      </div>
    </MutationProvider>
  );
}
