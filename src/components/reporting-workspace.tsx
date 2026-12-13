"use client";
import Link from "next/link";
import { money } from "@/lib/billing/contract";
import { FinancialReport } from "./financial-report";
import { useRouter } from "next/navigation";
import { useState, useRef, useTransition } from "react";
import { formatInTimeZone } from "date-fns-tz";
import type { ReportingWorkspace as W } from "@/lib/reporting/service";
import type { MetricDefinition } from "@/lib/reporting/definitions";
import { generateReportAction } from "@/app/report-actions";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
function Definition({ d }: { d: MetricDefinition }) {
  return (
    <details className="report-definition">
      <summary>Definition & interpretation</summary>
      <p>{d.meaning}</p>
      <dl className="report-definition-list">
        <div>
          <dt>Included</dt>
          <dd>{d.includes}</dd>
        </div>
        <div>
          <dt>Excluded</dt>
          <dd>{d.excludes}</dd>
        </div>
        <div>
          <dt>Date used</dt>
          <dd>
            {d.dateField} ·{" "}
            {d.basis === "instant"
              ? "Clinic midnight to next-day midnight, converted to UTC; end exclusive."
              : d.basis === "date"
                ? "Date-only value, inclusive start and end; no UTC conversion."
                : d.basis === "cutoff"
                  ? "Cumulative history before the end-date cutoff; start date does not limit this measure."
                  : d.basis === "current"
                    ? "Current state at generation; selected dates do not reconstruct past state."
                    : "Unavailable"}
          </dd>
        </div>
        <div>
          <dt>Interpretation</dt>
          <dd>{d.interpretation}</dd>
        </div>
      </dl>
      <small>
        Definition version {d.version} · {d.unit}
      </small>
    </details>
  );
}
function Pages({
  current,
  total,
  label,
  href,
}: {
  current: number;
  total: number;
  label: string;
  href: (n: number) => string;
}) {
  return (
    <nav className="billing-actions" aria-label={label}>
      <span>
        Page {current} · {total} records
      </span>
      {current > 1 && <Link href={href(current - 1)}>Previous</Link>}
      {current * 20 < total && <Link href={href(current + 1)}>Next</Link>}
    </nav>
  );
}
export function ReportingWorkspace({ w }: { w: W }) {
  const router = useRouter(),
    [dirty, setDirty] = useState(false),
    [busy, setBusy] = useState(false),
    [refreshing, startRefresh] = useTransition(),
    [message, setMessage] = useState(""),
    [metrics, setMetrics] = useState(["appointments.starts"]),
    [location, setLocation] = useState(""),
    [provider, setProvider] = useState(""),
    retry = useRef({ body: "", key: "" });
  useUnsavedPatientChanges(dirty);
  const live = w.definitions.filter((d) => d.state === "available"),
    planned = w.definitions.filter((d) => d.state === "planned"),
    selected = w.selected;
  const financeOrder = [
    "patient_balance",
    "insurance_balance",
    "credit",
    "net_balance",
    "recorded_payments",
    "insurer_payments",
    "charges",
    "adjustments",
    "reconciliation",
    "aging",
    "collection_exceptions",
  ].map((id) => "financial." + id);
  const displayResults = selected
    ? [...selected.results].sort((a, b) => {
        const ai = financeOrder.indexOf(a.definition.id),
          bi = financeOrder.indexOf(b.definition.id);
        return (ai < 0 ? 100 : ai) - (bi < 0 ? 100 : bi);
      })
    : [];
  const conflicts = live.filter(
    (d) =>
      metrics.includes(d.id) &&
      ((location && !d.dimensions.includes("location")) ||
        (provider && !d.dimensions.includes("provider"))),
  );
  const href = (patch: Record<string, string | number>) => {
    const p = new URLSearchParams({
      ...(selected ? { run: selected.id, metric: selected.metricId } : {}),
      historyPage: String(w.historyPage),
      sourcePage: String(w.sourcePage),
      dayPage: String(selected?.finance?.dailyPage || 1),
    });
    for (const [k, v] of Object.entries(patch)) p.set(k, String(v));
    return "/reports?" + p;
  };
  const stamp = (v: string, tz = w.timezone) =>
    formatInTimeZone(new Date(v), tz, "MMM d, yyyy h:mm a zzz");
  const measure = (d: MetricDefinition) => (
    <div key={d.id}>
      <label className="billing-check">
        <input
          type="checkbox"
          checked={metrics.includes(d.id)}
          disabled={!metrics.includes(d.id) && metrics.length >= 16}
          onChange={(e) =>
            setMetrics((ids) =>
              e.target.checked ? [...ids, d.id] : ids.filter((id) => id !== d.id),
            )
          }
        />
        {d.label}
      </label>
      <small>
        {d.dateField} ·{" "}
        {d.dimensions.length
          ? "Supports " + d.dimensions.join(" and ") + " filters"
          : "Practice-wide; no provider or location filter"}
      </small>
      <Definition d={d} />
    </div>
  );
  return (
    <div className="billing-stack">
      {selected && (
        <>
          <section className="card padded billing-stack">
            <div className="report-heading">
              <div>
                <span className="eyebrow">Synthetic local data · Saved snapshot</span>
                <h2>{selected.title}</h2>
                <p>
                  {selected.window.from} through {selected.window.through} ·{" "}
                  {selected.window.timezone}
                </p>
                <small>
                  {selected.practiceName} · {selected.scope.locationName} ·{" "}
                  {selected.scope.providerName}
                  <br />
                  Generated {stamp(selected.generatedAt, selected.window.timezone)} by{" "}
                  {selected.actorName}
                </small>
              </div>
              <div className="billing-actions">
                <a
                  className="button secondary"
                  href={`/api/reports/${selected.id}/export?kind=summary`}
                >
                  Export summary CSV
                </a>
                <a
                  className="button secondary"
                  href={`/api/reports/${selected.id}/export?kind=sources`}
                >
                  Export sources CSV
                </a>
              </div>
            </div>
            <p>
              Results retain the source state at generation. Re-run to capture changes; source links
              open current records.
            </p>
            <div className="report-metric-grid">
              {displayResults.map((r) => (
                <article className="report-metric" key={r.definition.id}>
                  <span>{r.definition.domain}</span>
                  <h3>{r.definition.label}</h3>
                  <p className="report-value">
                    {r.value === null
                      ? "Unavailable"
                      : r.definition.unit === "USD_MINOR"
                        ? money(r.value)
                        : r.definition.unit === "BASIS_POINTS"
                          ? (r.value / 100).toLocaleString("en-US", { maximumFractionDigits: 2 }) +
                            "%"
                          : r.value.toLocaleString("en-US", { maximumFractionDigits: 2 })}{" "}
                    <small>
                      {r.value === null || r.definition.unit === "BASIS_POINTS"
                        ? ""
                        : r.definition.unit === "USD_MINOR"
                          ? "USD"
                          : r.value === 1
                            ? {
                                appointments: "appointment",
                                tasks: "task",
                                encounters: "encounter",
                                "ledger entries": "ledger entry",
                              }[r.definition.unit] || r.definition.unit
                            : r.definition.unit}
                    </small>
                  </p>
                  <Link href={href({ metric: r.definition.id, sourcePage: 1 }) + "#report-sources"}>
                    {r.definition.phase === "10C" || r.definition.unit === "USD_MINOR"
                      ? "Review source records"
                      : `Review ${r.value?.toLocaleString("en-US")} source ${r.value === 1 ? "record" : "records"}`}
                  </Link>
                  {r.unavailableReason && <p className="notice">{r.unavailableReason}</p>}
                  {r.ratio && (
                    <p>
                      Reserved {r.ratio.numerator.toLocaleString("en-US")} / bookable{" "}
                      {r.ratio.denominator.toLocaleString("en-US")} minutes. Ratio contributions are
                      minutes, not percentages.
                    </p>
                  )}
                  {r.definition.basis === "current" && (
                    <p>Current at generation · independent of selected dates</p>
                  )}
                  {r.breakdown && (
                    <ul>
                      {r.breakdown.map((b) => (
                        <li key={b.label}>
                          {b.label}: {b.unit === "USD_MINOR" ? money(b.value) : b.value}
                        </li>
                      ))}
                    </ul>
                  )}
                  <Definition d={r.definition} />
                </article>
              ))}
            </div>
          </section>
          {selected.finance && (
            <FinancialReport info={selected.finance} runId={selected.id} href={href} />
          )}
          <section className="card padded" id="report-sources">
            <h2>Source evidence</h2>
            <div className="billing-actions">
              {displayResults.map((r) => (
                <Link
                  key={r.definition.id}
                  href={href({ metric: r.definition.id, sourcePage: 1 })}
                  aria-current={selected.metricId === r.definition.id ? "page" : undefined}
                >
                  {r.definition.label}
                </Link>
              ))}
            </div>
            <p>
              Source contributions reconcile to additive values. Utilization divides reserved by
              bookable minutes; unavailable results have incomplete or missing configuration. CSV
              exports include all source records. Stock quantities remain separate by item and unit.
            </p>
            {selected.sourceRows.map((r) => (
              <article className="work-row" key={r.id}>
                <div className="inventory-position">
                  <strong>
                    <Link href={r.href}>
                      {r.label} · {r.id}
                    </Link>
                  </strong>
                  <p>
                    {r.basisDate.length === 10
                      ? r.basisDate
                      : stamp(r.basisDate, selected.window.timezone)}{" "}
                    · {r.status.replaceAll("_", " ")} · Contribution{" "}
                    {selected.results.find((v) => v.definition.id === selected.metricId)?.definition
                      .unit === "USD_MINOR"
                      ? money(r.contribution)
                      : r.contribution}
                  </p>
                  <small>
                    {r.locationName} · {r.providerName}
                    {r.version !== null
                      ? ` · Source version ${r.version}`
                      : " · Preserved source evidence"}
                  </small>
                  {r.stockUnit && (
                    <p>
                      {r.quantity === null ? "Unknown quantity" : `${r.quantity} ${r.stockUnit}`}
                      {r.changeQuantity !== undefined && (
                        <>
                          {" "}
                          · Opening {r.openingQuantity ?? "unknown"} · Period change{" "}
                          {r.changeQuantity}
                        </>
                      )}
                    </p>
                  )}
                  {r.ageDays !== undefined && (
                    <p>
                      Age {r.ageDays} clinic days{r.dueOn ? ` · Due ${r.dueOn}` : ""}
                    </p>
                  )}
                  {r.intervalEnd && (
                    <p>Through {stamp(r.intervalEnd, selected.window.timezone)} (end exclusive)</p>
                  )}
                  {r.denominator !== undefined && (
                    <p>
                      Reserved {r.numerator} / bookable {r.denominator} minutes
                    </p>
                  )}
                  {r.provenance && (
                    <p>
                      {r.provenance.replaceAll("_", " ")}
                      {r.originalId ? ` · Corrects ${r.originalId}` : ""}
                      {r.sourceEntryId ? ` · Receipt source ${r.sourceEntryId}` : ""}
                    </p>
                  )}
                </div>
              </article>
            ))}
            {!selected.sourceRows.length && <p>No matching source records at generation time.</p>}
            <Pages
              current={w.sourcePage}
              total={selected.sourceTotal}
              label="Report source pages"
              href={(n) => href({ sourcePage: n })}
            />
          </section>
        </>
      )}
      <section className="card padded" id="report-builder">
        <details key={selected?.id || "new"} open={!selected}>
          <summary>{selected ? "Generate another report" : "Generate report"}</summary>
          <p>
            Choose measures whose definitions match the question. All dates use {w.timezone}; limits
            are 366 days and 5,000 source records per metric. Financial measures use practice-wide
            scope and at most 5,000 total ledger, allocation and collection-history records.
            Coverage-gap analysis is limited to 31 days. Select up to 16 measures per report.
          </p>
          <form
            className="billing-stack"
            onChange={() => setDirty(true)}
            onSubmit={async (e) => {
              e.preventDefault();
              const d = new FormData(e.currentTarget),
                input = {
                  title: String(d.get("title") || ""),
                  from: String(d.get("from") || ""),
                  through: String(d.get("through") || ""),
                  location,
                  provider,
                  metrics,
                  reviewed: d.has("reviewed"),
                  reviewedTimezone: w.timezone,
                  registryFingerprint: w.registryFingerprint,
                };
              const body = JSON.stringify(input);
              if (retry.current.body !== body) retry.current = { body, key: crypto.randomUUID() };
              setBusy(true);
              setMessage("");
              try {
                const r = await generateReportAction({ ...input, operationKey: retry.current.key });
                if (!r.ok) {
                  setMessage(r.error);
                  return;
                }
                setDirty(false);
                startRefresh(() => router.push("/reports?run=" + r.id));
              } catch {
                setMessage(
                  "Unable to generate the report. Your settings are kept; retry when connected.",
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            <fieldset className="staff-fields" disabled={busy || refreshing}>
              <label>
                Report title
                <input
                  name="title"
                  required
                  minLength={3}
                  maxLength={120}
                  defaultValue="Practice activity"
                />
              </label>
              <div className="staff-time-fields">
                <label>
                  From clinic date
                  <input
                    name="from"
                    type="date"
                    required
                    defaultValue={w.today.slice(0, 7) + "-01"}
                  />
                </label>
                <label>
                  Through clinic date
                  <input name="through" type="date" required defaultValue={w.today} />
                </label>
                <label>
                  Report location
                  <select
                    aria-label="Report location"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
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
                  Report provider
                  <select
                    aria-label="Report provider"
                    value={provider}
                    onChange={(e) => setProvider(e.target.value)}
                  >
                    <option value="">All providers</option>
                    {w.providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                        {p.inactive ? " (inactive)" : ""}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="billing-actions">
                {live.some((d) => d.domain === "Financial") && (
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() => {
                      setMetrics(live.filter((d) => d.domain === "Financial").map((d) => d.id));
                      setLocation("");
                      setProvider("");
                      setDirty(true);
                    }}
                  >
                    Financial overview · practice-wide
                  </button>
                )}
                {["Schedule operations", "Stock & purchasing", "Workload", "Staff coverage"].map(
                  (name) => {
                    const defs = live.filter(
                      (d) =>
                        d.phase === "10C" &&
                        (name === "Schedule operations"
                          ? d.domain === "Schedule operations"
                          : name === "Stock & purchasing"
                            ? ["Stock operations", "Purchasing operations"].includes(d.domain)
                            : name === "Staff coverage"
                              ? d.domain === "Staff operations"
                              : ["Workload", "Clinical workload"].includes(d.domain)),
                    );
                    return (
                      defs.length > 0 && (
                        <button
                          key={name}
                          type="button"
                          className="button secondary"
                          onClick={() => {
                            setMetrics(defs.map((d) => d.id));
                            setProvider("");
                            if (name === "Workload") setLocation("");
                            setDirty(true);
                          }}
                        >
                          {name}
                        </button>
                      )
                    );
                  },
                )}
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => {
                    setMetrics(["appointments.starts"]);
                    setDirty(true);
                  }}
                >
                  Appointment starts only
                </button>
              </div>
              <fieldset>
                <legend>Measures · {metrics.length} of 16 selected</legend>
                <div className="billing-stack">
                  {live.filter((d) => d.domain !== "Financial" && d.phase !== "10C").map(measure)}
                  {[...new Set(live.filter((d) => d.phase === "10C").map((d) => d.domain))].map(
                    (domain) => (
                      <details
                        key={domain}
                        open={live.some((d) => d.domain === domain && metrics.includes(d.id))}
                      >
                        <summary>{domain}</summary>
                        <div className="billing-stack">
                          {live
                            .filter((d) => d.phase === "10C" && d.domain === domain)
                            .map(measure)}
                        </div>
                      </details>
                    ),
                  )}
                  {live.some((d) => d.domain === "Financial") && (
                    <details open={metrics.some((id) => id.startsWith("financial."))}>
                      <summary>Financial measures</summary>
                      <div className="billing-stack">
                        {live.filter((d) => d.domain === "Financial").map(measure)}
                      </div>
                    </details>
                  )}
                </div>
              </fieldset>
              {conflicts.length > 0 && (
                <p className="notice" role="alert">
                  {conflicts.map((d) => d.label).join(", ")} cannot use the selected
                  provider/location scope. Clear the filters or deselect these measures.
                </p>
              )}
              <label className="billing-check">
                <input name="reviewed" type="checkbox" required />I reviewed the metric definitions,
                filters and clinic timezone
              </label>
              {message && (
                <p className="notice" role="status">
                  {message}
                </p>
              )}
              <button className="button primary" disabled={!metrics.length || !!conflicts.length}>
                {busy || refreshing ? "Generating…" : "Save report snapshot"}
              </button>
            </fieldset>
          </form>
        </details>
      </section>
      <section className="card padded">
        <h2>Your saved reports · {w.historyTotal}</h2>
        <p>
          Private to your account in this practice. Current permissions apply when opening and
          exporting saved results.
        </p>
        {w.history.map((r) => (
          <article className="work-row" key={r.id}>
            <div>
              <strong>
                <Link href={href({ run: r.id, metric: "", sourcePage: 1 })}>{r.title}</Link>
              </strong>
              <p>
                {stamp(r.createdAt)} · {r.metricKeys.length} measures · Synthetic local data
              </p>
            </div>
          </article>
        ))}
        {!w.history.length && <p>No saved reports available for your current role.</p>}
        <Pages
          current={w.historyPage}
          total={w.historyTotal}
          label="Saved report pages"
          href={(n) => href({ historyPage: n })}
        />
      </section>
      {planned.length > 0 && (
        <section className="card padded">
          <details>
            <summary>Planned report sources</summary>
            <p>
              These measures are unavailable until their source workflows and reporting adapters
              exist. Unavailable does not mean zero.
            </p>
            {planned.map((d) => (
              <article className="work-row" key={d.id}>
                <div>
                  <h3>{d.label}</h3>
                  <p>Planned · {d.phase}</p>
                  <Definition d={d} />
                </div>
              </article>
            ))}
          </details>
        </section>
      )}
    </div>
  );
}
