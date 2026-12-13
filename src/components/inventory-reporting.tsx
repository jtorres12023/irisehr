"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  useTransition,
  type ReactNode,
} from "react";
import type { InventoryReportingWorkspace as W } from "@/lib/inventory/reporting-service";
import { inventoryReportingAction } from "@/app/inventory-actions";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
const Busy = createContext<(value: boolean) => void>(() => {});
function EditForm({
  kind,
  base,
  source,
  children,
  label,
  onSaved,
}: {
  kind: string;
  base: Record<string, unknown>;
  source: string;
  children: ReactNode;
  label: string;
  onSaved?: (id: string) => void;
}) {
  const setBusy = useContext(Busy),
    router = useRouter(),
    [dirty, setDirty] = useState(false),
    [captured, setCaptured] = useState(source),
    [message, setMessage] = useState(""),
    retry = useRef({ body: "", key: "" });
  useUnsavedPatientChanges(dirty);
  useEffect(() => {
    if (!dirty) setCaptured(source);
  }, [source, dirty]);
  return (
    <form
      className="billing-stack"
      onChange={() => setDirty(true)}
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget,
          fd = new FormData(form),
          values = Object.fromEntries(fd.entries());
        delete values.reviewed;
        const input = {
          ...values,
          ...base,
          kind,
          ...(["POLICY", "LOT", "ALLOCATE"].includes(kind) ? { sourceFingerprint: captured } : {}),
          ...(kind === "PREVIEW" ? {} : { reviewed: fd.has("reviewed") }),
          ...(kind === "POLICY" ? { enabled: fd.has("enabled") } : {}),
        };
        const body = JSON.stringify(input);
        if (retry.current.body !== body) retry.current = { body, key: crypto.randomUUID() };
        setBusy(true);
        setMessage("");
        try {
          const r = await inventoryReportingAction({ ...input, operationKey: retry.current.key });
          if (!r.ok) {
            setMessage(r.error);
            return;
          }
          setDirty(false);
          form.reset();
          setMessage(kind === "COMMIT" ? "Count batch posted." : "Inventory reporting saved.");
          if (onSaved) onSaved(r.id);
          else router.refresh();
        } catch {
          setMessage("Unable to save. Your draft is kept; retry when connected.");
        } finally {
          setBusy(false);
        }
      }}
    >
      {children}
      {kind !== "PREVIEW" && (
        <>
          <label>
            Source / reason
            <textarea
              name="reason"
              aria-label="Source / reason"
              required
              minLength={3}
              maxLength={500}
            />
          </label>
          <label className="billing-check">
            <input name="reviewed" type="checkbox" required />I reviewed the stock unit, quantities
            and source
          </label>
        </>
      )}
      {dirty && captured !== source && (
        <p role="alert">
          Inventory source changed. Your draft is kept; reload and review before saving.
        </p>
      )}
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      <button className="button primary">{label}</button>
    </form>
  );
}
function Pager({
  page,
  total,
  href,
  label,
}: {
  page: number;
  total: number;
  href: (p: number) => string;
  label: string;
}) {
  return (
    <nav className="billing-actions" aria-label={label}>
      <span>
        Page {page} · {total} records
      </span>
      {page > 1 && <Link href={href(page - 1)}>Previous</Link>}
      {page * 20 < total && <Link href={href(page + 1)}>Next</Link>}
    </nav>
  );
}
const statusLabels: Record<string, string> = {
  unknown: "Opening unknown",
  unconfigured: "No reorder policy",
  reorder: "Reorder suggested",
  "on-order": "Covered by open order",
  healthy: "Above minimum",
  inactive: "Inactive",
};
export function InventoryReporting({ w }: { w: W }) {
  const [busy, setBusy] = useState(false),
    [refreshing, startRefresh] = useTransition(),
    router = useRouter();
  const go = (href: string) => startRefresh(() => router.push(href));
  const href = (patch: Record<string, string | number>) => {
    const p = new URLSearchParams({
      ...w.filters,
      ...(w.selected ? { stock: w.selected.stockId } : {}),
      ...(w.preview ? { preview: w.preview.id } : {}),
      page: String(w.page),
      lotPage: String(w.lotPage),
      historyPage: String(w.historyPage),
      importPage: String(w.importPage),
    });
    for (const [k, v] of Object.entries(patch)) p.set(k, String(v));
    return "/inventory/reporting?" + p;
  };
  const exports = (kind: string) =>
    "/api/inventory/export?" + new URLSearchParams({ ...w.filters, kind });
  const selected = w.selected;
  return (
    <Busy.Provider
      value={(v) => {
        setBusy(v);
        if (!v) startRefresh(() => router.refresh());
      }}
    >
      <fieldset className="inventory-surface" disabled={busy || refreshing}>
        <div className="billing-stack">
          <section className="card padded">
            <form className="work-filters" data-workspace-navigation="true">
              <label>
                Find stock
                <input name="q" defaultValue={w.filters.q} />
              </label>
              <label>
                Report location
                <select
                  aria-label="Report location"
                  name="location"
                  defaultValue={w.filters.location}
                >
                  <option value="">All locations</option>
                  {w.locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Stock status
                <select aria-label="Stock status" name="status" defaultValue={w.filters.status}>
                  <option value="">All stock</option>
                  {Object.entries(statusLabels).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                  <option value="expiry">Expired or expiring in 30 days</option>
                </select>
              </label>
              <label>
                Movements from
                <input name="from" type="date" defaultValue={w.filters.from} max={w.date} />
              </label>
              <label>
                Movements through
                <input name="through" type="date" defaultValue={w.filters.through} max={w.date} />
              </label>
              <button className="button secondary">Apply report filters</button>
            </form>
            <p>
              Current as of {w.date} · {w.timezone}. {w.summary.reorder} stock records need
              replenishment · {w.summary.unknown} openings unknown · {w.summary.expiry} have
              recorded expiry concerns.
            </p>
            <p>
              Suggestions use current on-hand minus recorded expired stock plus open purchase-order
              quantities. Unassigned stock has unknown lot/expiry. Suggestions never place an order.
            </p>
            <div className="billing-actions">
              {w.manager && <Link href="/inventory/purchasing">Review purchasing & receiving</Link>}
              <a href={exports("balances")}>Export balances CSV</a>
              <a href={exports("movements")}>Export movements CSV</a>
              <a href={exports("lots")}>Export lots CSV</a>
              {w.manager && <a href={exports("counts")}>Download count template</a>}
            </div>
          </section>
          <section className="card padded">
            <h2>Stock & replenishment · {w.total}</h2>
            {w.rows.map((r) => (
              <article className="work-row" key={r.stockId}>
                <div className="inventory-position">
                  <strong>
                    <Link href={`/inventory/${r.itemId}`}>
                      {r.sku} · {r.name}
                    </Link>
                  </strong>
                  <p>
                    {r.location} · {statusLabels[r.status]}
                  </p>
                  <div className="billing-actions">
                    <span>
                      On hand: <strong>{r.onHand ?? "Unknown"}</strong>
                    </span>
                    <span>
                      On order: <strong>{r.onOrder}</strong>
                    </span>
                    <span>
                      Suggested:{" "}
                      <strong>
                        {r.suggested} {r.unit}
                      </strong>
                    </span>
                  </div>
                  <small>
                    Expired: {r.expired} · Expires within 30 days: {r.expiring} · Unassigned:{" "}
                    {r.unassigned ?? "Unknown"} {r.unit}
                  </small>
                  <details>
                    <summary>Reconcile movements</summary>
                    <p>
                      {w.filters.from} through {w.filters.through}: before {r.before} + change{" "}
                      {r.change} = closing {r.closing ?? "Unknown"} {r.unit}. Current on-hand:{" "}
                      {r.onHand ?? "Unknown"}.
                    </p>
                    {r.period.map((m) => (
                      <p key={m.id}>
                        {m.date} · {m.kind.replaceAll("_", " ")} · {m.quantity} {r.unit} ·{" "}
                        {m.reason} · {m.actorName}
                      </p>
                    ))}
                    {!r.period.length && <p>No movements in this interval.</p>}
                  </details>
                  <Link href={href({ stock: r.stockId, historyPage: 1 }) + "#manage-stock"}>
                    {w.manager ? "Manage reorder policy & lots" : "View lot details"}
                  </Link>
                </div>
              </article>
            ))}
            {!w.rows.length && <p>No matching stock records.</p>}
            <Pager
              page={w.page}
              total={w.total}
              label="Stock report pages"
              href={(p) => href({ page: p })}
            />
          </section>
          <section className="card padded">
            <h2>Recorded lots & expiry · {w.lotTotal}</h2>
            <p>
              Current allocated quantities; expiry warnings use the clinic date. An expiry date is
              valid through that day. Unknown expiry remains explicit.
            </p>
            {w.lots.map((l) => (
              <div className="work-row" key={l.stockId + l.id}>
                <div>
                  <strong>
                    {l.sku} · {l.code}
                  </strong>
                  <p>
                    {l.location} · {l.quantity} {l.unit} ·{" "}
                    {l.expiresOn
                      ? (l.expiresOn < w.date ? "Expired " : "Expires ") + l.expiresOn
                      : "Expiry unknown"}
                  </p>
                </div>
              </div>
            ))}
            {!w.lots.length && <p>No nonzero assigned lots in this selection.</p>}
            <Pager
              page={w.lotPage}
              total={w.lotTotal}
              label="Lot report pages"
              href={(p) => href({ lotPage: p })}
            />
          </section>
          {selected && (
            <section className="card padded billing-stack" id="manage-stock">
              <h2>
                {selected.sku} · {selected.location}
              </h2>
              <p>
                On hand {selected.onHand ?? "Unknown"} · Unassigned{" "}
                {selected.unassigned ?? "Unknown"} {selected.unit}
              </p>
              {w.manager && (
                <>
                  <details open>
                    <summary>Reorder policy</summary>
                    <EditForm
                      key={selected.stockId + ":" + (selected.policy?.version || 0)}
                      kind="POLICY"
                      base={{ stockId: selected.stockId, version: selected.policy?.version || 0 }}
                      source={w.sourceFingerprint}
                      label="Save reorder policy"
                    >
                      <label className="billing-check">
                        <input
                          name="enabled"
                          type="checkbox"
                          defaultChecked={selected.policy?.enabled || false}
                        />
                        Enable reorder guidance
                      </label>
                      <div className="staff-time-fields">
                        <label>
                          Reorder minimum
                          <input
                            name="minimum"
                            required
                            pattern="[0-9]+"
                            inputMode="numeric"
                            defaultValue={selected.policy?.minimum ?? 0}
                          />
                        </label>
                        <label>
                          Reorder target
                          <input
                            name="target"
                            required
                            pattern="[0-9]+"
                            inputMode="numeric"
                            defaultValue={selected.policy?.target ?? 0}
                          />
                        </label>
                      </div>
                      <small>
                        {selected.unit}. Guidance applies at or below the minimum; target must be at
                        least the minimum.
                      </small>
                    </EditForm>
                    {selected.policy && (
                      <small>
                        Updated by {selected.policy.actorName} · {selected.policy.updatedAt}
                      </small>
                    )}
                  </details>
                  <details>
                    <summary>Record lot identity</summary>
                    <p>
                      Lot code and expiry are preserved once recorded. This creates no stock. For a
                      metadata correction, release attribution and record a distinct corrected lot
                      with a reason.
                    </p>
                    <EditForm
                      key={selected.stockId + "lot"}
                      kind="LOT"
                      base={{ itemId: selected.itemId }}
                      source={w.sourceFingerprint}
                      label="Record lot"
                    >
                      <label>
                        Lot code
                        <input name="code" required maxLength={80} />
                      </label>
                      <label>
                        Lot expiry (optional)
                        <input name="expiresOn" type="date" />
                      </label>
                    </EditForm>
                  </details>
                  <details>
                    <summary>Assign or release lot quantities</summary>
                    <p>
                      Attribute physically verified stock without changing on-hand. Release
                      incorrect attribution before assigning to a different lot. Receipts initially
                      remain unassigned; use their delivery evidence when attributing them.
                    </p>
                    <EditForm
                      key={selected.stockId + "allocation"}
                      kind="ALLOCATE"
                      base={{ stockId: selected.stockId }}
                      source={w.sourceFingerprint}
                      label="Save lot attribution"
                    >
                      <label>
                        Stock lot
                        <select aria-label="Stock lot" name="lotId" required defaultValue="">
                          <option value="">Choose lot</option>
                          {selected.lots.map((l) => (
                            <option key={l.id} value={l.id}>
                              {l.code} · {l.quantity} {selected.unit} ·{" "}
                              {l.expiresOn || "Expiry unknown"}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Lot attribution direction
                        <select aria-label="Lot attribution direction" name="direction">
                          <option value="ASSIGN">Assign from unassigned stock</option>
                          <option value="RELEASE">Release to unassigned stock</option>
                        </select>
                      </label>
                      <label>
                        Lot quantity
                        <input name="quantity" inputMode="numeric" pattern="[0-9]+" required />
                      </label>
                    </EditForm>
                  </details>
                  <Link href={`/inventory/${selected.itemId}/operations?stock=${selected.stockId}`}>
                    Count, adjust or transfer this stock
                  </Link>
                </>
              )}
              <h3>Lot attribution history · {w.historyTotal}</h3>
              {w.history.map((h) => (
                <div className="work-row" key={h.id}>
                  <div>
                    <strong>
                      {h.code} · {h.quantity > 0 ? "+" : ""}
                      {h.quantity} {selected.unit}
                    </strong>
                    <p>{h.reason}</p>
                    <small>
                      {h.actorName} · {h.createdAt} ·{" "}
                      {h.movementId
                        ? "Linked physical stock movement"
                        : "Attribution only; on-hand unchanged"}
                    </small>
                  </div>
                </div>
              ))}
              <Pager
                page={w.historyPage}
                total={w.historyTotal}
                label="Lot history pages"
                href={(p) => href({ historyPage: p })}
              />
            </section>
          )}
          {w.manager && (
            <section className="card padded billing-stack">
              <h2>Reviewed CSV cycle counts</h2>
              <p>
                Download the template, enter actual observed whole-unit counts and optionally a lot
                ID for the difference. Use 1–200 rows, one row per stock record, under 100 KB. Every
                row must match its stock ID, SKU, unit and location. Previewing never changes stock.
              </p>
              <details>
                <summary>Preview count file</summary>
                <EditForm
                  kind="PREVIEW"
                  base={{}}
                  source={w.sourceFingerprint}
                  label="Preview count CSV"
                  onSaved={(id) => go(href({ preview: id }))}
                >
                  <label>
                    Load count CSV
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      onChange={async (e) => {
                        const file = e.currentTarget.files?.[0],
                          form = e.currentTarget.form;
                        if (!file || !form) return;
                        const area = form.elements.namedItem("csv") as HTMLTextAreaElement;
                        if (file.size > 100000) {
                          area.value = "File exceeds the 100 KB limit.";
                          return;
                        }
                        area.value = await file.text();
                        area.dispatchEvent(new Event("input", { bubbles: true }));
                      }}
                    />
                  </label>
                  <label>
                    Count CSV
                    <textarea
                      name="csv"
                      aria-label="Count CSV"
                      required
                      maxLength={100000}
                      rows={6}
                      placeholder="stock_id,sku,unit,location_id,observed,lot_id"
                    />
                  </label>
                </EditForm>
              </details>
              {w.preview && (
                <div className="billing-stack">
                  <h3>Count preview · {w.preview.rows.length} rows</h3>
                  <p>Batch reference: CSV-{w.preview.id.toUpperCase()}</p>
                  <small>
                    Prepared by {w.preview.actorName} · {w.preview.createdAt}
                  </small>
                  {w.preview.committed ? (
                    <p className="notice" role="status">
                      This count batch was posted. Original preview retained.
                    </p>
                  ) : (
                    w.preview.stale && (
                      <p role="alert">
                        Preview source changed. Create a new preview before posting.
                      </p>
                    )
                  )}
                  {w.preview.rows.map((r) => (
                    <div className="work-row" key={r.row}>
                      <div>
                        <strong>
                          Row {r.row} · {r.sku || "Unidentified stock"}
                        </strong>
                        <p>
                          {r.error
                            ? "Exception: " + r.error
                            : `Book ${r.book} → Observed ${r.observed} ${r.unit} · Difference ${Number(r.observed) - r.book!} · ${r.lotId ? "Selected lot" : "Unassigned"}`}
                        </p>
                      </div>
                    </div>
                  ))}
                  {!w.preview.committed &&
                    !w.preview.stale &&
                    !w.preview.rows.some((r) => r.error) && (
                      <EditForm
                        kind="COMMIT"
                        base={{ previewId: w.preview.id }}
                        source={w.sourceFingerprint}
                        label="Post reviewed count batch"
                      >
                        <p>
                          Post all {w.preview.rows.length} counts atomically. Any conflict rejects
                          the entire batch; original counts and history remain preserved.
                        </p>
                      </EditForm>
                    )}
                  {w.preview.rows.some((r) => r.error) && (
                    <p>
                      Correct every exception in the file and create a new preview. No rows have
                      been posted.
                    </p>
                  )}
                </div>
              )}
              <details>
                <summary>Count import review history · {w.importTotal}</summary>
                {w.imports.map((p) => (
                  <article className="work-row" key={p.id}>
                    <div>
                      <Link href={href({ preview: p.id })}>
                        {p.rowCount} rows · {p.exceptions} exceptions ·{" "}
                        {p.posted ? "Posted" : "Preview only"}
                      </Link>
                      <p>
                        Prepared by {p.actorName} · {p.createdAt}
                      </p>
                      {p.posted && (
                        <small>
                          Posted by {p.posted.actorName} · {p.posted.createdAt}
                        </small>
                      )}
                    </div>
                  </article>
                ))}
                <Pager
                  page={w.importPage}
                  total={w.importTotal}
                  label="Count import history pages"
                  href={(p) => href({ importPage: p })}
                />
              </details>
            </section>
          )}
        </div>
      </fieldset>
    </Busy.Provider>
  );
}
