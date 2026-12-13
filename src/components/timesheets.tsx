"use client";
import Link from "next/link";
import { OvertimeSummary } from "./overtime-summary";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatInTimeZone } from "date-fns-tz";
import type { TimesheetWorkspace as W } from "@/lib/time-clock/review-workspace";
import type { previewTimeSheet } from "@/lib/time-clock/review-service";
import { timesheetAction, timesheetPreviewAction } from "@/app/timesheet-actions";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
const duration = (ms: number | null | undefined) =>
  ms == null
    ? "Unresolved"
    : `${Math.floor(ms / 3600000)}h ${String(Math.floor(ms / 60000) % 60).padStart(2, "0")}m ${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}s`;
function Review() {
  return (
    <>
      <label>
        Reason
        <input name="reason" required minLength={3} maxLength={1000} />
      </label>
      <label className="billing-check">
        <input type="checkbox" name="reviewed" required />I reviewed this time and action
      </label>
    </>
  );
}
function PaySummary({ pay }: { pay?: NonNullable<W["sheet"]>["current"]["pay"] }) {
  if (!pay)
    return (
      <p>
        This saved version predates pay categories; its original worked-time evidence remains
        frozen.
      </p>
    );
  return (
    <div className="billing-stack">
      <div className="report-metric-grid">
        <article className="report-metric">
          <h4>Paid non-worked time</h4>
          <p>{duration(pay.paidNonWorkedMs)}</p>
        </article>
        <article className="report-metric">
          <h4>Unpaid leave</h4>
          <p>{duration(pay.unpaidNonWorkedMs)}</p>
        </article>
        <article className="report-metric">
          <h4>Holiday hours actually worked</h4>
          <p>{duration(pay.holidayWorkedMs)}</p>
        </article>
        <article className="report-metric">
          <h4>Holiday premium designation</h4>
          <p>{duration(pay.holidayPremiumMs)}</p>
        </article>
      </div>
      <p>
        Non-worked time: holiday {duration(pay.totals.HOLIDAY)} · sick {duration(pay.totals.SICK)} ·
        PTO {duration(pay.totals.PTO)}. Premium designations do not add hours to recorded work.
        Leave balances remain untracked; weekly classification is shown separately below. Monetary
        pay is not calculated.
      </p>
      <details>
        <summary>Preserved hour-entry history ({pay.entries.length})</summary>
        {pay.entries.map((e) => (
          <p key={e.id}>
            {e.code} · {e.day} · {e.minutes} minutes · {e.state}
            {e.voided ? " · void" : ""}
            {e.acknowledged ? " · acknowledged" : ""}
            <br />
            Recorded export code {e.configSnapshot.category.payrollCode} · category v
            {e.configSnapshot.category.version}
          </p>
        ))}
      </details>
    </div>
  );
}
export function Timesheets({ w }: { w: W }) {
  const router = useRouter(),
    [busy, start] = useTransition(),
    [error, setError] = useState(""),
    [dirty, setDirty] = useState(false),
    [preview, setPreview] = useState<Awaited<ReturnType<typeof previewTimeSheet>> | null>(null),
    [sourceKey, setSourceKey] = useState(""),
    [requestVersion, setRequestVersion] = useState(0),
    [startedAt, setStarted] = useState(""),
    [endedAt, setEnded] = useState(""),
    [breaks, setBreaks] = useState<{ startsAt: string; endsAt: string }[]>([]),
    [precise, setPrecise] = useState(false),
    [location, setLocation] = useState(w.locations.length === 1 ? w.locations[0].id : ""),
    retry = useRef<{ fingerprint: string; key: string } | null>(null);
  useUnsavedPatientChanges(dirty);
  const own = w.viewerId === w.userId,
    base = w.manager ? "/timekeeping" : "/timesheets",
    selected = w.rows.find((r) => r.sourceKey === sourceKey),
    sheet = w.sheet;
  function url(extra: Record<string, string | number> = {}) {
    const q = new URLSearchParams();
    if (w.manager) q.set("employee", w.userId);
    if (sheet) q.set("sheet", sheet.id);
    for (const [k, v] of Object.entries(extra)) q.set(k, String(v));
    return base + "?" + q;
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
  async function save(
    kind: "REQUEST" | "DECIDE" | "CREATE" | "CHANGE" | "GRANT",
    data: Record<string, unknown>,
  ) {
    setError("");
    const fingerprint = JSON.stringify({ kind, data });
    if (retry.current?.fingerprint !== fingerprint)
      retry.current = { fingerprint, key: crypto.randomUUID() };
    let r;
    try {
      r = await timesheetAction(kind, { ...data, operationKey: retry.current.key });
    } catch {
      setError("Connection lost. Retry the same action or refresh to check its result.");
      return;
    }
    if (!r.ok) {
      setError(r.error);
      return;
    }
    retry.current = null;
    setDirty(false);
    setPreview(null);
    if (kind === "CREATE") router.push(url({ sheet: r.id }) + "#timesheet-review");
    else if (kind === "REQUEST") {
      setRequestVersion((v) => v + 1);
      setSourceKey("");
      setStarted("");
      setEnded("");
      setBreaks([]);
    }
    router.refresh();
  }
  const reviewed = (fd: FormData) => ({
    reason: String(fd.get("reason") || ""),
    reviewed: fd.get("reviewed") === "on",
  });
  const stamp = (s: string | null) =>
    s ? formatInTimeZone(s, w.timezone, "MMM d, yyyy · h:mm a xxx") : "Still open";
  const local = (s: string) => formatInTimeZone(s, w.timezone, "yyyy-MM-dd'T'HH:mm");
  function choose(key: string) {
    setSourceKey(key);
    const r = w.rows.find((r) => r.sourceKey === key);
    setPrecise(false);
    setStarted(r ? local(r.startedAt) : "");
    setEnded(r?.endedAt ? local(r.endedAt) : "");
    setLocation(r?.locationId || (w.locations.length === 1 ? w.locations[0].id : ""));
    if (r) {
      const b = [];
      for (let i = 0; i < r.punches.length; i++)
        if (r.punches[i].kind === "BREAK_START") {
          const end = r.punches[i + 1];
          if (end)
            b.push({ startsAt: local(r.punches[i].occurredAt), endsAt: local(end.occurredAt) });
        }
      setBreaks(b);
    } else setBreaks([]);
    setDirty(true);
  }
  function decisionForm(
    id: string,
    kind: "APPROVED" | "REJECTED" | "ACKNOWLEDGED" | "WITHDRAWN",
    label: string,
  ) {
    return (
      <form
        className="billing-form"
        key={id + kind}
        onChange={() => setDirty(true)}
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          start(() => save("DECIDE", { ...reviewed(fd), correctionId: id, kind }));
        }}
      >
        <Review />
        <button className="button primary" disabled={busy}>
          {label}
        </button>
      </form>
    );
  }
  return (
    <>
      <div className="billing-actions">
        {w.manager && (
          <Link
            className="button secondary"
            href={"/timekeeping/reports?employee=" + encodeURIComponent(w.userId)}
          >
            Time reports & exports
          </Link>
        )}
        <Link
          className="button secondary"
          href={w.manager ? `/timekeeping/pay-time?employee=${w.userId}` : "/pay-time"}
        >
          Leave & holiday hours
        </Link>
      </div>
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      {w.manager && (
        <section className="card padded">
          <h2>Employee review</h2>
          <form className="billing-actions" action={base} data-workspace-navigation>
            <label>
              Employee
              <select name="employee" defaultValue={w.userId} aria-label="Employee">
                {w.employees.map((e) => (
                  <option key={e.id} value={e.userId!}>
                    {e.displayName}
                    {!e.active ? " · inactive" : ""}
                  </option>
                ))}
              </select>
            </label>
            <button className="button secondary">Open employee</button>
          </form>
          <p>
            Manager access is limited to timekeeping. Another manager must review your own
            corrections and timesheets.
          </p>
        </section>
      )}
      {!w.manager && w.canManage && (
        <Link href="/timekeeping">Open manager timekeeping review</Link>
      )}
      <section className="card padded">
        <h2>{w.employeeName} · effective recorded time</h2>
        <p>
          Approved corrections replace the interval used for review. Original punches remain
          unchanged. Times are displayed in {w.timezone}.
        </p>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Shift / location</th>
                <th>Working</th>
                <th>Breaks</th>
                <th>Evidence</th>
              </tr>
            </thead>
            <tbody>
              {w.rows.map((r) => (
                <tr key={r.sourceKey}>
                  <td>
                    {stamp(r.startedAt)} – {stamp(r.endedAt)}
                    <br />
                    {r.locationName}
                  </td>
                  <td>{duration(r.workMs)}</td>
                  <td>{duration(r.breakMs)}</td>
                  <td>
                    {r.correctionId
                      ? `Approved correction${r.acknowledged ? " · acknowledged" : " · employee acknowledgement needed"}`
                      : "Original clock record"}
                    {r.needsReview && " · long shift needs review"}
                    <details>
                      <summary>Original punches</summary>
                      {r.originalPunches.length ? (
                        <ol>
                          {r.originalPunches.map((p) => (
                            <li key={p.id}>
                              {p.kind.replaceAll("_", " ")} · {stamp(p.occurredAt)} · {p.actorName}
                            </li>
                          ))}
                        </ol>
                      ) : (
                        <p>No original punches exist for this missing-shift correction.</p>
                      )}
                    </details>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {pager("sourcePage", w.sourcePage, w.sourceTotal)}
      </section>
      <section className="card padded">
        <h2>Request a time correction</h2>
        <p>
          {own
            ? "Propose the time you actually worked. An independent manager must approve it."
            : "Propose corrected time for this employee; approval and employee acknowledgement remain recorded separately."}{" "}
          Include actual breaks. Do not use this form for paid leave or holiday credits.
        </p>
        <details open={!w.manager && w.correctionCount === 0}>
          <summary>Propose corrected intervals</summary>
          <form
            key={w.basisFingerprint + sourceKey + requestVersion}
            className="billing-form"
            onChange={() => setDirty(true)}
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              start(() =>
                save("REQUEST", {
                  ...reviewed(fd),
                  userId: w.userId,
                  sessionId: selected?.sessionId || "",
                  supersedesId: selected?.correctionId || "",
                  locationId: location,
                  timezone: w.timezone,
                  startedAt,
                  endedAt,
                  breaks,
                  basisFingerprint: w.basisFingerprint,
                }),
              );
            }}
          >
            <label>
              Shift to correct
              <select
                aria-label="Shift to correct"
                value={sourceKey}
                onChange={(e) => choose(e.target.value)}
              >
                <option value="">Missing entire shift</option>
                {w.rows.map((r) => (
                  <option key={r.sourceKey} value={r.sourceKey}>
                    {stamp(r.startedAt)} · {r.locationName}
                    {!r.endedAt ? " · still open" : ""}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Correction location
              <select
                aria-label="Correction location"
                required
                value={location}
                disabled={!!selected}
                onChange={(e) => setLocation(e.target.value)}
              >
                <option value="">Choose a location</option>
                {selected && !w.locations.some((l) => l.id === selected.locationId) && (
                  <option value={selected.locationId}>{selected.locationName}</option>
                )}
                {w.locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="billing-check">
              <input
                type="checkbox"
                checked={precise}
                onChange={(e) => {
                  setPrecise(e.target.checked);
                  setStarted("");
                  setEnded("");
                  setBreaks([]);
                }}
              />
              Use precise timestamps with UTC offset for a repeated clock-change hour
            </label>
            {precise && (
              <p>
                Use an ISO timestamp such as 2026-11-01T01:30:00-06:00. The offset distinguishes
                repeated local times. Normal local inputs reject ambiguous/nonexistent times.
              </p>
            )}
            <div className="staff-time-fields">
              <label>
                Corrected start
                <input
                  type={precise ? "text" : "datetime-local"}
                  required
                  value={startedAt}
                  onChange={(e) => setStarted(e.target.value)}
                />
              </label>
              <label>
                Corrected end
                <input
                  type={precise ? "text" : "datetime-local"}
                  required
                  value={endedAt}
                  onChange={(e) => setEnded(e.target.value)}
                />
              </label>
            </div>
            {breaks.map((b, i) => (
              <div className="staff-time-fields" key={i}>
                <label>
                  Break {i + 1} start
                  <input
                    type={precise ? "text" : "datetime-local"}
                    required
                    value={b.startsAt}
                    onChange={(e) =>
                      setBreaks((old) =>
                        old.map((x, n) => (n === i ? { ...x, startsAt: e.target.value } : x)),
                      )
                    }
                  />
                </label>
                <label>
                  Break {i + 1} end
                  <input
                    type={precise ? "text" : "datetime-local"}
                    required
                    value={b.endsAt}
                    onChange={(e) =>
                      setBreaks((old) =>
                        old.map((x, n) => (n === i ? { ...x, endsAt: e.target.value } : x)),
                      )
                    }
                  />
                </label>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => setBreaks((old) => old.filter((_, n) => n !== i))}
                >
                  Remove break {i + 1}
                </button>
              </div>
            ))}
            <button
              type="button"
              className="button secondary"
              disabled={breaks.length >= 20}
              onClick={() => {
                setBreaks((old) => [...old, { startsAt: "", endsAt: "" }]);
                setDirty(true);
              }}
            >
              Add actual break
            </button>
            <Review />
            <button className="button primary" disabled={busy}>
              Submit correction request
            </button>
          </form>
        </details>
      </section>
      <section className="card padded">
        <h2>Correction requests & decisions</h2>
        {w.corrections.map((c) => (
          <article className="timekeeping-record" key={c.id}>
            <h3>
              {c.state.replaceAll("_", " ")}
              {c.acknowledged ? " · acknowledged" : ""}
            </h3>
            <p>
              {stamp(c.startedAt)} – {stamp(c.endedAt)} · {c.locationName}
            </p>
            <p>
              Requested by {c.actorName} · {c.reason}
            </p>
            <p>
              {c.breaks.length} recorded break interval(s).{" "}
              {c.supersedesId && "Replaces an earlier approved correction."}
            </p>
            {c.stale && (
              <p className="notice">
                Clock time or approved corrections changed after this request. Withdraw or reject
                it, then submit a fresh proposal.
              </p>
            )}
            <details>
              <summary>Decision history</summary>
              {c.events.map((e) => (
                <p key={e.id}>
                  {e.kind} · {e.actorName} · {stamp(e.createdAt)}
                  <br />
                  {e.reason}
                </p>
              ))}
            </details>
            {w.manager && !own && c.state === "REQUESTED" && (
              <details>
                <summary>Review correction</summary>
                {!c.stale && decisionForm(c.id, "APPROVED", "Approve correction")}
                {decisionForm(c.id, "REJECTED", "Reject correction")}
              </details>
            )}
            {own && c.state === "REQUESTED" && decisionForm(c.id, "WITHDRAWN", "Withdraw request")}
            {own &&
              c.state === "APPROVED" &&
              !c.acknowledged &&
              decisionForm(c.id, "ACKNOWLEDGED", "Acknowledge approved correction")}
          </article>
        ))}
        {!w.corrections.length && <p>No correction requests recorded.</p>}
        {pager("correctionPage", w.correctionPage, w.correctionCount)}
      </section>
      <section className="card padded">
        <h2>Timesheet periods</h2>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Dates</th>
                <th>State</th>
                <th>Version</th>
              </tr>
            </thead>
            <tbody>
              {w.sheets.map((s) => (
                <tr key={s.id}>
                  <td>
                    <Link href={url({ sheet: s.id }) + "#timesheet-review"}>
                      {s.from} through {s.through}
                    </Link>
                  </td>
                  <td>{s.state}</td>
                  <td>{s.version}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {pager("sheetPage", w.sheetPage, w.sheetCount)}
        <details>
          <summary>Create a timesheet period</summary>
          <form
            className="billing-form"
            onChange={() => setDirty(true)}
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              start(() =>
                save("CREATE", {
                  ...reviewed(fd),
                  userId: w.userId,
                  from: String(fd.get("from")),
                  through: String(fd.get("through")),
                }),
              );
            }}
          >
            <div className="staff-time-fields">
              <label>
                Period from
                <input type="date" name="from" required defaultValue={w.defaultFrom} />
              </label>
              <label>
                Period through
                <input type="date" name="through" required defaultValue={w.defaultThrough} />
              </label>
            </div>
            <p>Choose up to 31 clinic dates. Periods for this employee cannot overlap.</p>
            <Review />
            <button className="button primary" disabled={busy}>
              Create timesheet
            </button>
          </form>
        </details>
      </section>
      {sheet && (
        <section className="card padded" id="timesheet-review">
          <h2>Selected timesheet · {sheet.state}</h2>
          <p>
            {sheet.from} through {sheet.through} · {sheet.timezone} · version {sheet.version}
          </p>
          {sheet.state !== "DRAFT" && sheet.savedEvidence.window && (
            <>
              <h3>Frozen {sheet.state.toLowerCase()} evidence</h3>
              <PaySummary pay={sheet.savedEvidence.pay} />
              <OvertimeSummary evidence={sheet.savedEvidence.overtime} />
              <p>
                Working {duration(sheet.savedEvidence.workMs)} · breaks{" "}
                {duration(sheet.savedEvidence.breakMs)} · {sheet.savedEvidence.rows.length} source
                interval(s).
              </p>
              <p>
                {sheet.fingerprint === sheet.current.fingerprint
                  ? "Current sources still match this submitted evidence."
                  : "Sources changed after submission. A fresh employee submission is required before approval."}
              </p>
            </>
          )}
          <details>
            <summary>Current period evidence · {sheet.current.issues.length} exceptions</summary>
            <PaySummary pay={sheet.current.pay} />
            <OvertimeSummary evidence={sheet.current.overtime} />
            <p>
              Working {duration(sheet.current.workMs)} · breaks {duration(sheet.current.breakMs)}
            </p>
            <ul>
              {sheet.current.issues.map((i, n) => (
                <li key={n}>
                  {i.code} · {i.message}
                </li>
              ))}
            </ul>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Interval</th>
                    <th>Working</th>
                    <th>Breaks</th>
                    <th>Source</th>
                  </tr>
                </thead>
                <tbody>
                  {sheet.current.rows.map((r) => (
                    <tr key={r.sourceKey}>
                      <td>
                        {stamp(r.startedAt)} – {stamp(r.endedAt)}
                      </td>
                      <td>{duration(r.workMs)}</td>
                      <td>{duration(r.breakMs)}</td>
                      <td>{r.correctionId ? "Approved correction" : "Original clock"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
          {((own && sheet.state === "DRAFT") ||
            (w.manager && !own && sheet.state === "SUBMITTED")) && (
            <>
              <button
                className="button secondary"
                disabled={busy}
                onClick={() =>
                  start(async () => {
                    setError("");
                    setPreview(null);
                    const r = await timesheetPreviewAction({
                      sheetId: sheet.id,
                      version: sheet.version,
                    });
                    if (r.ok) setPreview(r.preview);
                    else setError(r.error);
                  })
                }
              >
                Review fresh timesheet evidence
              </button>
              {preview && (
                <form
                  key={preview.fingerprint}
                  className="billing-form"
                  onChange={() => setDirty(true)}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const fd = new FormData(e.currentTarget);
                    start(() =>
                      save("CHANGE", {
                        ...reviewed(fd),
                        sheetId: sheet.id,
                        version: sheet.version,
                        kind: own ? "SUBMIT" : "APPROVE",
                        previewFingerprint: preview.fingerprint,
                      }),
                    );
                  }}
                >
                  <p>
                    Fresh evidence: {duration(preview.workMs)} working · {duration(preview.breakMs)}{" "}
                    breaks · {preview.issues.length} blocking exceptions.
                  </p>
                  <ul>
                    {preview.issues.map((i, n) => (
                      <li key={n}>
                        {i.code} · {i.message}
                      </li>
                    ))}
                  </ul>
                  <PaySummary pay={preview.pay} />
                  <OvertimeSummary evidence={preview.overtime} />
                  <Review />
                  <button className="button primary" disabled={busy || !!preview.issues.length}>
                    {own ? "Submit timesheet for review" : "Approve submitted timesheet"}
                  </button>
                </form>
              )}
            </>
          )}
          {w.manager && !own && ["SUBMITTED", "APPROVED"].includes(sheet.state) && (
            <details>
              <summary>
                {sheet.state === "APPROVED"
                  ? "Reopen approved timesheet"
                  : "Return timesheet to employee"}
              </summary>
              <form
                className="billing-form"
                onChange={() => setDirty(true)}
                onSubmit={(e) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  start(() =>
                    save("CHANGE", {
                      ...reviewed(fd),
                      sheetId: sheet.id,
                      version: sheet.version,
                      kind: sheet.state === "APPROVED" ? "REOPEN" : "RETURN",
                      previewFingerprint: "",
                    }),
                  );
                }}
              >
                <p>
                  Prior review versions remain immutable. Reopening permits changes to the period's
                  effective source time.
                </p>
                <Review />
                <button className="button primary" disabled={busy}>
                  {sheet.state === "APPROVED" ? "Reopen timesheet" : "Return timesheet"}
                </button>
              </form>
            </details>
          )}
          <h3>Immutable review history</h3>
          {sheet.events.map((e) => {
            const p = e.snapshot as unknown as {
              workMs?: number;
              breakMs?: number;
              pay?: NonNullable<W["sheet"]>["current"]["pay"];
              overtime?: NonNullable<W["sheet"]>["current"]["overtime"];
            };
            return (
              <details key={e.id}>
                <summary>
                  {e.kind} · v{e.version} · {e.actorName} · {stamp(e.createdAt)}
                </summary>
                <p>{e.reason}</p>
                {p.workMs !== undefined && (
                  <p>
                    Frozen working {duration(p.workMs)} · breaks {duration(p.breakMs)}
                  </p>
                )}
                {p.workMs !== undefined && (
                  <>
                    <PaySummary pay={p.pay} />
                    <OvertimeSummary evidence={p.overtime} />
                  </>
                )}
              </details>
            );
          })}
          {pager("eventPage", w.eventPage, sheet.eventCount)}
        </section>
      )}
      {w.manager && w.canGrant && (
        <section className="card padded">
          <details>
            <summary>Timekeeping-manager access</summary>
            <p>
              Administrators retain review access. Delegating timekeeping access does not grant
              patient-chart or financial permissions.
            </p>
            {w.grants.map((g) => (
              <details key={g.userId}>
                <summary>
                  {g.user.name} · {g.timekeepingManager ? "delegated manager" : "not delegated"}
                  {!g.active ? " · inactive account membership" : ""}
                </summary>
                <form
                  key={g.timekeepingVersion}
                  className="billing-form"
                  onChange={() => setDirty(true)}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const fd = new FormData(e.currentTarget);
                    start(() =>
                      save("GRANT", {
                        ...reviewed(fd),
                        userId: g.userId,
                        version: g.timekeepingVersion,
                        enabled: !g.timekeepingManager,
                      }),
                    );
                  }}
                >
                  <Review />
                  <button className="button primary" disabled={busy}>
                    {g.timekeepingManager ? "Revoke delegated access" : "Grant timekeeping access"}
                  </button>
                </form>
              </details>
            ))}
          </details>
        </section>
      )}
    </>
  );
}
