"use client";
import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatInTimeZone } from "date-fns-tz";
import type { TimeClockWorkspace as W } from "@/lib/time-clock/service";
import { timeClockAction } from "@/app/time-clock-actions";
const duration = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};
const labels: Record<string, string> = {
  CLOCK_IN: "Clock in",
  BREAK_START: "Start break",
  BREAK_END: "End break",
  CLOCK_OUT: "Clock out",
};
export function TimeClock({ w }: { w: W }) {
  const router = useRouter(),
    [busy, start] = useTransition(),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [location, setLocation] = useState(w.locations.length === 1 ? w.locations[0].id : ""),
    [elapsed, setElapsed] = useState(0),
    retry = useRef<{ fingerprint: string; key: string } | null>(null);
  useEffect(() => {
    setElapsed(0);
    const base = performance.now(),
      tick = setInterval(() => setElapsed(performance.now() - base), 1000),
      refresh = () => router.refresh(),
      poll = setInterval(refresh, 60000);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
      window.removeEventListener("focus", refresh);
    };
  }, [w.now, router]);
  const current = w.current,
    todayDelta = current
      ? Math.max(
          0,
          Math.min(Date.parse(w.now) + elapsed, Date.parse(w.todayWindow.endExclusive)) -
            Date.parse(w.now),
        )
      : 0;
  async function punch(kind: string) {
    setError("");
    setNotice("");
    const data =
      kind === "CLOCK_IN"
        ? {
            kind,
            sessionId: "",
            version: 0,
            profileId: w.profile?.id,
            profileVersion: w.profile?.version,
            locationId: location,
            timezone: w.timezone,
          }
        : { kind, sessionId: current?.id, version: current?.version, timezone: w.timezone };
    const fingerprint = JSON.stringify(data);
    if (retry.current?.fingerprint !== fingerprint)
      retry.current = { fingerprint, key: crypto.randomUUID() };
    let r;
    try {
      r = await timeClockAction({ ...data, operationKey: retry.current.key });
    } catch {
      setError(
        "Connection lost. Retry this same action or refresh to check whether it was recorded.",
      );
      return;
    }
    if (!r.ok) {
      setError(r.error);
      return;
    }
    retry.current = null;
    setNotice(`${labels[kind]} recorded.`);
    router.refresh();
  }
  function url(extra: Record<string, string | number>) {
    const q = new URLSearchParams({ from: w.from, through: w.through });
    for (const [k, v] of Object.entries(extra)) q.set(k, String(v));
    return "/time-clock?" + q;
  }
  const stamp = (s: string, tz = w.timezone) =>
    formatInTimeZone(s, tz, "MMM d, yyyy · h:mm:ss a xxx");
  return (
    <>
      {error && (
        <p className="notice error" role="alert">
          {error}{" "}
          <button
            className="button secondary"
            onClick={() => {
              setError("");
              router.refresh();
            }}
          >
            Refresh clock
          </button>
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {w.overtimeProgress.assigned && (
        <section className="card padded" aria-label="Workweek progress">
          <h2>Workweek progress</h2>
          <p>
            {((w.overtimeProgress.eligibleMs || 0) / 3600000).toFixed(2)} overtime-eligible hours as
            of the last refresh. Final totals require the complete week.
          </p>
          {w.overtimeProgress.warnings.map((x) => (
            <p className="notice" key={x}>
              {x}
            </p>
          ))}
          {w.overtimeProgress.hasExceptions && <p>Pay-hour review exceptions need attention.</p>}
          <Link href="/pay-time">Review workweek policy & hours</Link>
        </section>
      )}
      {w.unacknowledgedPayEntries > 0 && (
        <p className="notice">
          {w.unacknowledgedPayEntries} approved hour entry or void(s) need your acknowledgement.{" "}
          <Link href="/pay-time">Review leave & holiday time</Link>.
        </p>
      )}
      {w.unacknowledgedCorrections > 0 && (
        <p className="notice">
          {w.unacknowledgedCorrections} approved time correction(s) await your acknowledgement.{" "}
          <Link href="/timesheets">Review in My timesheets</Link>.
        </p>
      )}
      <section className="card padded" aria-labelledby="clock-status">
        <div className="billing-actions">
          <h2 id="clock-status" aria-live="polite">
            {current ? (current.status === "BREAK" ? "On break" : "Working") : "Clocked out"}
          </h2>
          <span>{w.timezone}</span>
        </div>
        {current ? (
          <>
            <p>
              <strong>{current.locationName}</strong> · clocked in{" "}
              {stamp(current.startedAt, current.timezone)}
            </p>
            {current.timezone !== w.timezone && (
              <p>This shift preserves its original timezone: {current.timezone}.</p>
            )}
            <div className="report-metric-grid">
              <article className="report-metric">
                <h3>Shift working time</h3>
                <p className="report-value">
                  {duration(current.workMs + (current.status === "WORKING" ? elapsed : 0))}
                </p>
              </article>
              <article className="report-metric">
                <h3>Shift break time</h3>
                <p className="report-value">
                  {duration(current.breakMs + (current.status === "BREAK" ? elapsed : 0))}
                </p>
              </article>
            </div>
            {current.needsReview && (
              <p className="notice" role="alert">
                This shift has been open more than 16 hours. Check for a missing clock-out. Time has
                not been adjusted automatically. Request a correction in My timesheets if a punch
                was missed.
              </p>
            )}
            {!w.profile?.active && (
              <p>
                Your staff profile is inactive or unavailable. You can finish recording this open
                shift; a new shift requires an active linked profile.
              </p>
            )}
            <div className="billing-actions">
              <button
                className="button primary"
                disabled={busy}
                onClick={() =>
                  start(() => punch(current.status === "BREAK" ? "BREAK_END" : "BREAK_START"))
                }
              >
                {current.status === "BREAK" ? "End break" : "Start break"}
              </button>
              <button
                className="button secondary"
                disabled={busy}
                onClick={() => start(() => punch("CLOCK_OUT"))}
              >
                {current.status === "BREAK" ? "Clock out & end break" : "Clock out"}
              </button>
            </div>
            <p>
              Last recorded action: {stamp(current.lastPunchAt, current.timezone)}. Location remains
              fixed for this shift.
            </p>
          </>
        ) : (
          <>
            <p>Choose the clinic where you are starting work.</p>
            <form
              className="billing-form"
              onSubmit={(e) => {
                e.preventDefault();
                start(() => punch("CLOCK_IN"));
              }}
            >
              <label>
                Work location
                <select
                  aria-label="Work location"
                  value={location}
                  required
                  onChange={(e) => setLocation(e.target.value)}
                  disabled={busy || !w.profile?.active}
                >
                  <option value="">Choose a location</option>
                  {w.locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="button primary"
                disabled={busy || !w.profile?.active || !w.locations.length}
              >
                Clock in
              </button>
            </form>
            {!w.profile?.active && (
              <p className="notice">
                An administrator needs to link your active staff profile to your individual account
                before you can clock in.
              </p>
            )}
            {w.profile?.active && !w.locations.length && (
              <p className="notice">
                Your staff profile needs an eligible clinic location before you can clock in.
              </p>
            )}
          </>
        )}
        <p className="muted">
          Actions use the server clock. Recorded work and breaks are kept separately, without
          rounding, automatic break deductions or payroll calculations.
        </p>
      </section>
      <section className="card padded">
        <h2>Today · {w.today}</h2>
        <p>Only time within this clinic day is included, even if a shift started yesterday.</p>
        <div className="report-metric-grid">
          <article className="report-metric">
            <h3>Recorded working time</h3>
            <p className="report-value">
              {duration(w.todayWorkMs + (current?.status === "WORKING" ? todayDelta : 0))}
            </p>
          </article>
          <article className="report-metric">
            <h3>Recorded break time</h3>
            <p className="report-value">
              {duration(w.todayBreakMs + (current?.status === "BREAK" ? todayDelta : 0))}
            </p>
          </article>
        </div>
        <p>
          Live totals are provisional until the next recorded action. This is your personal history;
          timesheet submission and correction review are available in My timesheets.
        </p>
      </section>
      <section className="card padded">
        <h2>My shift history</h2>
        <form className="billing-actions" action="/time-clock">
          <label>
            History from
            <input type="date" name="from" required defaultValue={w.from} />
          </label>
          <label>
            History through
            <input type="date" name="through" required defaultValue={w.through} />
          </label>
          <button className="button secondary">Apply dates</button>
        </form>
        <p>
          Shifts overlapping these clinic dates are listed. The totals below cover each whole shift.
        </p>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Clock in</th>
                <th>Clock out</th>
                <th>Location</th>
                <th>Working</th>
                <th>Breaks</th>
                <th>Status / history</th>
              </tr>
            </thead>
            <tbody>
              {w.history.map((s) => (
                <tr key={s.id}>
                  <td>
                    {stamp(s.startedAt, s.timezone)}
                    <br />
                    {s.timezone}
                  </td>
                  <td>{s.endedAt ? stamp(s.endedAt, s.timezone) : "Still open"}</td>
                  <td>{s.locationName}</td>
                  <td>{duration(s.workMs)}</td>
                  <td>{duration(s.breakMs)}</td>
                  <td>
                    {s.status.replaceAll("_", " ")}
                    {s.correctionId && " · approved correction"}
                    {s.needsReview && " · needs review"}
                    <br />
                    <Link href={url({ shift: s.id, page: w.currentPage })}>View punches</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!w.history.length && <p>No recorded shifts overlap this range.</p>}
        <nav className="billing-actions" aria-label="Shift history pages">
          <span>
            Page {w.currentPage} · {w.historyCount} shifts
          </span>
          {w.currentPage > 1 && <Link href={url({ page: w.currentPage - 1 })}>Previous</Link>}
          {w.currentPage * 20 < w.historyCount && (
            <Link href={url({ page: w.currentPage + 1 })}>Next</Link>
          )}
        </nav>
      </section>
      {w.selected && (
        <section className="card padded">
          <h2>Original punch history</h2>
          <p>
            {w.selected.staffName} · {w.selected.locationName} · {w.selected.timezone}
          </p>
          {w.selected.correctionId && (
            <p>
              An approved correction determines the displayed totals. The original punch sequence
              below remains unchanged.
            </p>
          )}
          <ol>
            {w.selected.punches.map((p) => (
              <li key={p.id}>
                <strong>{labels[p.kind]}</strong> · {stamp(p.occurredAt, w.selected!.timezone)} ·
                recorded by {p.actorName}
              </li>
            ))}
          </ol>
          <p>
            These original timestamps cannot be edited or deleted. Correction requests and manager
            review are available in My timesheets.
          </p>
        </section>
      )}
    </>
  );
}
