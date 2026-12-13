"use client";
import { useEffect, useState, useMemo, useId } from "react";
import Link from "next/link";
import { formatInTimeZone } from "date-fns-tz";
import {
  metricKeys,
  metricDefinitions,
  measurementFilters,
  selectObservations,
  compareObservations,
  type MeasurementFilters,
  type Observation,
} from "@/lib/measurements/contract";
import type { MeasurementDataset } from "@/lib/measurements/service";
const number = (n: number) =>
  Number(n.toPrecision(10)).toLocaleString("en-US", { maximumFractionDigits: 8 });
const stageLabel: Record<string, string> = {
  EXAM: "Exam entry",
  OBJECTIVE: "Objective / autorefraction",
  SUBJECTIVE: "Reviewed subjective refraction",
  LENSOMETRY: "Existing glasses / lensometry",
  ALL: "All stages",
};
function PointPlot({ rows, timezone }: { rows: Observation[]; timezone: string }) {
  const tick = (n: number) =>
    Math.abs(n) >= 10000 || (Math.abs(n) > 0 && Math.abs(n) < 0.001)
      ? n.toExponential(2)
      : number(n);
  const title = useId(),
    left = 65,
    right = 610,
    top = 25,
    bottom = 205;
  const xs = rows.map((r) => Date.parse(r.measuredAt!)),
    ys = rows.map((r) => r.value!),
    minX = Math.min(...xs),
    maxX = Math.max(...xs),
    minY = Math.min(...ys),
    maxY = Math.max(...ys),
    padding = Math.max((maxY - minY) * 0.1, Math.abs(maxY) * 0.02, 0.1),
    lo = minY - padding,
    hi = maxY + padding;
  const x = (n: number) =>
      minX === maxX ? (left + right) / 2 : left + ((n - minX) / (maxX - minX)) * (right - left),
    y = (n: number) => bottom - ((n - lo) / (hi - lo)) * (bottom - top);
  return (
    <figure className="measurement-figure">
      <figcaption>
        {metricDefinitions[rows[0].metric].label} · {rows[0].eye} · {rows[0].unit} ·{" "}
        {rows[0].state === "DRAFT" ? "Provisional draft" : "Signed evidence"}
      </figcaption>
      <svg viewBox="0 0 640 250" role="group" aria-labelledby={title}>
        <title id={title}>Measured values over time; source-linked points, no interpolation</title>
        <line x1={left} y1={top} x2={left} y2={bottom} stroke="currentColor" />
        <line x1={left} y1={bottom} x2={right} y2={bottom} stroke="currentColor" />
        {[lo, (lo + hi) / 2, hi].map((n) => (
          <g key={n}>
            <line x1={left} x2={right} y1={y(n)} y2={y(n)} stroke="#dbe5e2" />
            <text x={left - 8} y={y(n) + 4} textAnchor="end" fontSize="11">
              {tick(n)}
            </text>
          </g>
        ))}
        {[minX, ...(minX === maxX ? [] : [maxX])].map((n) => (
          <text key={n} x={x(n)} y={bottom + 23} textAnchor="middle" fontSize="11">
            {formatInTimeZone(n, timezone, "MMM d, yyyy")}
          </text>
        ))}
        {rows.map((r) => (
          <a
            key={r.id}
            href={`/encounters/${r.encounterId}`}
            aria-label={`Open source: ${r.rawValue} ${r.unit}, ${r.eye}, ${r.measuredAt}`}
          >
            <circle
              cx={x(Date.parse(r.measuredAt!))}
              cy={y(r.value!)}
              r={5}
              fill={r.state === "DRAFT" ? "#a56b22" : "#16745e"}
              stroke="white"
              strokeWidth={1.5}
            >
              <title>
                {r.rawValue} {r.unit} · {r.eye} · {r.measuredAt} · {r.method}
              </title>
            </circle>
          </a>
        ))}
      </svg>
      <p>
        Horizontal axis: measured time in {timezone}. Vertical axis: {rows[0].unit}. Scales fit the
        displayed values; no reference ranges, fitted lines or clinical interpretation are added.
        Points may overlap; every observation remains in the table.
      </p>
    </figure>
  );
}
export function MeasurementTrends({ patientId }: { patientId: string }) {
  const [data, setData] = useState<MeasurementDataset | null>(null),
    [pending, setPending] = useState(true),
    [error, setError] = useState(""),
    [retry, setRetry] = useState(0),
    [filters, setFilters] = useState<MeasurementFilters>(() => measurementFilters.parse({})),
    [selected, setSelected] = useState<string[]>([]),
    [group, setGroup] = useState(""),
    [page, setPage] = useState(1),
    [advanced, setAdvanced] = useState(false);
  useEffect(() => {
    const c = new AbortController();
    setPending(true);
    setError("");
    setSelected([]);
    setData(null);
    fetch(`/api/patients/${patientId}/measurements`, { cache: "no-store", signal: c.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error((await r.json()).error || "Measurement history unavailable.");
        return r.json() as Promise<MeasurementDataset>;
      })
      .then(setData)
      .catch((e) => {
        if (!c.signal.aborted)
          setError(e instanceof Error ? e.message : "Measurement history unavailable.");
      })
      .finally(() => {
        if (!c.signal.aborted) setPending(false);
      });
    return () => c.abort();
  }, [patientId, retry]);
  const validFilters = measurementFilters.safeParse(filters);
  const rows = useMemo(
      () =>
        data && validFilters.success
          ? selectObservations(data.observations, validFilters.data, data.timezone)
          : [],
      [data, filters],
    ),
    groups = [...new Map(rows.filter((r) => r.comparable).map((r) => [r.groupKey, r])).values()],
    activeGroup = groups.find((g) => g.groupKey === group) || groups[0],
    plotRows = rows.filter((r) => r.comparable && r.groupKey === activeGroup?.groupKey),
    methods = [
      ...new Map(
        (data?.observations || [])
          .filter(
            (r) => r.metric === filters.metric && (filters.includeDrafts || r.state === "SIGNED"),
          )
          .map((r) => [r.methodKey, r.method || "Method not recorded"]),
      ).entries(),
    ].sort((a, b) => a[1].localeCompare(b[1]));
  const comparison = compareObservations(
      rows.find((r) => r.id === selected[0]),
      rows.find((r) => r.id === selected[1]),
    ),
    pages = Math.max(1, Math.ceil(rows.length / 20)),
    current = Math.min(page, pages),
    visible = [...rows].reverse().slice((current - 1) * 20, current * 20);
  function filter(key: keyof MeasurementFilters, value: string | boolean) {
    setFilters((f) => ({
      ...f,
      [key]: value,
      ...(["metric", "includeDrafts"].includes(key) ? { method: "" } : {}),
    }));
    setPage(1);
    setSelected([]);
    setGroup("");
  }
  function stamp(v: string | null) {
    return v && data ? formatInTimeZone(v, data.timezone, "MMM d, yyyy · HH:mm xxx") : "Unknown";
  }
  const query = new URLSearchParams(
    Object.entries(filters).map(([k, v]) => [k, typeof v === "boolean" ? (v ? "1" : "0") : v]),
  );
  query.set("format", "csv");
  if (data) query.set("fingerprint", data.fingerprint);
  return (
    <section className="card padded problem-workspace measurement-workspace">
      <div className="billing-actions">
        <h2>Longitudinal measurements</h2>
        <button
          className="button secondary"
          disabled={pending}
          onClick={() => setRetry((n) => n + 1)}
        >
          Refresh measurement sources
        </button>
      </div>
      <p>
        Signed snapshots are the default historical source. Unreviewed imports are excluded. Drafts
        are provisional and remain separate from signed comparisons.
      </p>
      {pending && <p role="status">Loading measurement evidence…</p>}
      {error && (
        <p role="alert" className="notice error">
          {error} Retry after reviewing access or source limits.
        </p>
      )}
      {data && (
        <>
          <div className="form-grid measurement-controls">
            <label>
              Measurement
              <select
                aria-label="Measurement"
                value={filters.metric}
                onChange={(e) => filter("metric", e.target.value)}
              >
                {metricKeys.map((k) => (
                  <option value={k} key={k}>
                    {metricDefinitions[k].label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Eye
              <select
                aria-label="Eye"
                value={filters.eye}
                onChange={(e) => filter("eye", e.target.value)}
              >
                <option value="ALL">Both eyes, separate observations</option>
                <option value="OD">Right eye (OD)</option>
                <option value="OS">Left eye (OS)</option>
              </select>
            </label>
          </div>
          <details open={advanced}>
            <summary
              onClick={(e) => {
                e.preventDefault();
                setAdvanced((v) => !v);
              }}
            >
              More comparison filters
            </summary>
            <div className="form-grid measurement-controls">
              <label>
                Measurement stage
                <select
                  aria-label="Measurement stage"
                  value={filters.stage}
                  onChange={(e) => filter("stage", e.target.value)}
                >
                  {Object.entries(stageLabel).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Recorded method/source
                <select
                  aria-label="Recorded method/source"
                  value={filters.method}
                  onChange={(e) => filter("method", e.target.value)}
                >
                  <option value="">All methods, separate comparison groups</option>
                  {methods.map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Date filter uses
                <select
                  aria-label="Date filter uses"
                  value={filters.timeBasis}
                  onChange={(e) => filter("timeBasis", e.target.value)}
                >
                  <option value="MEASURED">Measured time</option>
                  <option value="VISIT">Visit creation date</option>
                </select>
              </label>
              <label>
                From clinic date
                <input
                  aria-label="From clinic date"
                  type="date"
                  value={filters.from}
                  onChange={(e) => filter("from", e.target.value)}
                />
              </label>
              <label>
                Through clinic date
                <input
                  aria-label="Through clinic date"
                  type="date"
                  value={filters.through}
                  onChange={(e) => filter("through", e.target.value)}
                />
              </label>
            </div>
          </details>
          <label className="billing-check">
            <input
              type="checkbox"
              checked={filters.includeDrafts}
              onChange={(e) => filter("includeDrafts", e.target.checked)}
            />
            Include provisional draft measurements
          </label>
          <p>
            {rows.length} source observations · {rows.filter((r) => r.comparable).length} numeric
            observations with comparison context · as of {stamp(data.loadedAt)}. Missing/unknown
            values are retained and never replaced with zero. A bounded date filter excludes
            observations whose selected date basis is unknown.
          </p>
          {filters.from && filters.through && filters.from > filters.through ? (
            <p role="alert">Choose a through date on or after the from date.</p>
          ) : (
            <>
              {groups.length > 0 ? (
                <>
                  <label>
                    Plot comparison group
                    <select
                      aria-label="Plot comparison group"
                      value={activeGroup?.groupKey || ""}
                      onChange={(e) => setGroup(e.target.value)}
                    >
                      {groups.map((r) => (
                        <option key={r.groupKey} value={r.groupKey}>
                          {r.eye} · {stageLabel[r.stage] || r.stage} · {r.unit} · {r.method} ·{" "}
                          {["sphere", "cylinder", "axis"].includes(r.metric)
                            ? `${r.convention} · `
                            : ""}
                          {r.state}
                        </option>
                      ))}
                    </select>
                  </label>
                  <PointPlot rows={plotRows} timezone={data.timezone} />
                </>
              ) : (
                <p className="notice">
                  No comparable numeric observations for this selection. Review the source table for
                  missing data, acuity notation, circular axis values or unavailable comparison
                  context.
                </p>
              )}
              <section aria-label="Source comparison">
                <h3>Compare two observations</h3>
                <p>{comparison.message}</p>
                {comparison.compatible && (
                  <p role="status">
                    Numeric difference: {number(comparison.difference!)}{" "}
                    {rows.find((r) => r.id === selected[0])?.unit}
                  </p>
                )}
                {selected.length > 0 && (
                  <button className="button secondary" onClick={() => setSelected([])}>
                    Clear comparison
                  </button>
                )}
              </section>
              <div className="table-scroll">
                <table>
                  <caption>Original measurement values and provenance · newest first</caption>
                  <thead>
                    <tr>
                      <th>Select</th>
                      <th>Measured / visit</th>
                      <th>Eye / stage</th>
                      <th>Original value</th>
                      <th>Recorded context</th>
                      <th>Availability / comparison</th>
                      <th>Source</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Compare ${metricDefinitions[r.metric].label} ${r.eye}: ${r.rawValue || "missing"} at ${stamp(r.measuredAt)} · ${r.id}`}
                            checked={selected.includes(r.id)}
                            disabled={selected.length === 2 && !selected.includes(r.id)}
                            onChange={(e) =>
                              setSelected((s) =>
                                e.target.checked ? [...s, r.id] : s.filter((id) => id !== r.id),
                              )
                            }
                          />
                        </td>
                        <td>
                          {stamp(r.measuredAt)}
                          <br />
                          <small>
                            Visit {stamp(r.encounterAt)}
                            {r.state === "DRAFT" ? " · provisional draft" : " · signed"}
                          </small>
                        </td>
                        <td>
                          {r.eye}
                          <br />
                          {stageLabel[r.stage] || r.stage}
                        </td>
                        <td>
                          {r.rawValue ||
                            (r.availability === "SOURCE_UNAVAILABLE"
                              ? "Source unavailable — inspect original"
                              : "Not documented")}
                          {r.unit && ` ${r.unit}`}
                        </td>
                        <td>
                          {r.method || "Method unknown"}
                          <br />
                          {["sphere", "cylinder", "axis"].includes(r.metric) &&
                            `Convention: ${r.convention}`}
                        </td>
                        <td>
                          {r.availability.toLowerCase().replaceAll("_", " ")}
                          <br />
                          {r.comparable ? "Compatible context available" : r.reason}
                        </td>
                        <td>
                          <Link href={`/encounters/${r.encounterId}`}>Open source encounter</Link>
                          <details>
                            <summary>Source evidence</summary>
                            <p>
                              {r.sourceSection} · {r.sourceName}
                            </p>
                            <p>
                              Author/reviewer {r.author} · reviewed {stamp(r.recordedAt)} · signed{" "}
                              {stamp(r.signedAt)}
                            </p>
                            <p>
                              Retained record {r.sourceRecordId || "Exam field"} · encounter version{" "}
                              {r.encounterVersion} · message {r.sourceMessageId || "not applicable"}
                            </p>
                            {(r.sourceLocalTime || r.sourceTimeZone) && (
                              <p>
                                Original source time {r.sourceLocalTime || "not recorded"} ·
                                timezone {r.sourceTimeZone || "not recorded"}
                              </p>
                            )}
                          </details>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!rows.length && <p>No source observations match these filters.</p>}
              <nav className="billing-actions" aria-label="Measurement table pages">
                <span>
                  Page {current} of {pages} · all {rows.length} filtered observations are included
                  in CSV
                </span>
                {current > 1 && (
                  <button className="button secondary" onClick={() => setPage(current - 1)}>
                    Previous measurements
                  </button>
                )}
                {current < pages && (
                  <button className="button secondary" onClick={() => setPage(current + 1)}>
                    Next measurements
                  </button>
                )}
              </nav>
              <a
                className="button secondary"
                href={`/api/patients/${patientId}/measurements?${query}`}
              >
                Export filtered measurement CSV
              </a>
            </>
          )}
          {!!data.issues.length && (
            <details>
              <summary>Source-evidence exceptions · {data.issues.length}</summary>
              {data.issues.map((i, n) => (
                <p key={n}>
                  <Link href={`/encounters/${i.encounterId}`}>Source encounter</Link> · {i.message}
                </p>
              ))}
            </details>
          )}
          <details>
            <summary>Comparison rules and dataset evidence</summary>
            <p>
              Only exact recorded eye, stage, unit, method/source, cylinder convention and
              signed/draft groups are compared. Matching metadata does not establish identical
              testing conditions. No acuity conversion, cylinder transposition, axis interpolation,
              clinical interpretation or follow-up recommendation is generated.
            </p>
            <p>
              Dataset version {data.schemaVersion} · definitions {data.definitionVersion} ·
              fingerprint {data.fingerprint}
            </p>
          </details>
        </>
      )}
    </section>
  );
}
