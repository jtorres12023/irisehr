"use client";
import Link from "next/link";
import { OvertimePolicy } from "./overtime-policy";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatInTimeZone } from "date-fns-tz";
import type { PayTimeWorkspace as W } from "@/lib/time-clock/pay-workspace";
import { payCodes } from "@/lib/time-clock/pay-contract";
import { payTimeAction } from "@/app/pay-time-actions";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
const label: Record<string, string> = {
  HOLIDAY: "Holiday time off",
  SICK: "Sick time",
  PTO: "PTO / vacation",
  UNPAID: "Unpaid leave",
  HOLIDAY_WORK_PREMIUM: "Holiday work premium designation",
};
function Review() {
  return (
    <>
      <label>
        Reason
        <input name="reason" required minLength={3} maxLength={1000} />
      </label>
      <label className="billing-check">
        <input type="checkbox" name="reviewed" required />I reviewed this category, time and action
      </label>
    </>
  );
}
const hours = (minutes: number) =>
  `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
export function PayTime({ w }: { w: W }) {
  const router = useRouter(),
    [busy, start] = useTransition(),
    [error, setError] = useState(""),
    [dirty, setDirty] = useState(false),
    [categoryId, setCategory] = useState(""),
    [supersedes, setSupersedes] = useState(""),
    [startAt, setStart] = useState(""),
    [endAt, setEnd] = useState(""),
    [location, setLocation] = useState(w.locations.length === 1 ? w.locations[0].id : ""),
    [holiday, setHoliday] = useState(""),
    [leave, setLeave] = useState(""),
    [worked, setWorked] = useState(""),
    [precise, setPrecise] = useState(false),
    [nonce, setNonce] = useState(0),
    retry = useRef<{ fingerprint: string; key: string } | null>(null);
  useUnsavedPatientChanges(dirty);
  const own = w.viewerId === w.userId,
    base = w.manager ? "/timekeeping/pay-time" : "/pay-time",
    category = w.eligibleCategories.find((c) => c.id === categoryId),
    needsHoliday = !!category && ["HOLIDAY", "HOLIDAY_WORK_PREMIUM"].includes(category.code),
    premium = category?.code === "HOLIDAY_WORK_PREMIUM";
  const stamp = (s: string) => formatInTimeZone(s, w.timezone, "MMM d, yyyy · h:mm a xxx"),
    local = (s: string) => formatInTimeZone(s, w.timezone, "yyyy-MM-dd'T'HH:mm");
  function url(extra: Record<string, string | number> = {}) {
    const q = new URLSearchParams();
    if (w.manager) q.set("employee", w.userId);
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
  const reviewed = (fd: FormData) => ({
    reason: String(fd.get("reason") || ""),
    reviewed: fd.get("reviewed") === "on",
  });
  async function save(
    kind: "SETUP" | "CATEGORY" | "HOLIDAY" | "ENTRY" | "DECIDE",
    data: Record<string, unknown>,
    form?: HTMLFormElement,
  ) {
    setError("");
    const fingerprint = JSON.stringify({ kind, data });
    if (retry.current?.fingerprint !== fingerprint)
      retry.current = { fingerprint, key: crypto.randomUUID() };
    let r;
    try {
      r = await payTimeAction(kind, { ...data, operationKey: retry.current.key });
    } catch {
      setError("Connection lost. Retry this same action or refresh to check its result.");
      return;
    }
    if (!r.ok) {
      setError(r.error);
      return;
    }
    retry.current = null;
    setDirty(false);
    form?.reset();
    if (kind === "ENTRY") {
      setNonce((n) => n + 1);
      setSupersedes("");
      setStart("");
      setEnd("");
    }
    router.refresh();
  }
  function users(name: string, values: string[] = []) {
    return (
      <label>
        {name}
        <select
          multiple
          name="users"
          aria-label={name}
          defaultValue={values}
          size={Math.min(5, Math.max(2, w.employees.length))}
        >
          {w.employees
            .filter((e) => e.active)
            .map((e) => (
              <option key={e.id} value={e.userId!}>
                {e.displayName}
              </option>
            ))}
        </select>
      </label>
    );
  }
  function categoryForm(c: W["categories"][number] | null, code: string) {
    return (
      <form
        key={c?.id || "new"}
        className="billing-form"
        onChange={() => setDirty(true)}
        onSubmit={(e) => {
          e.preventDefault();
          const f = e.currentTarget,
            d = new FormData(f),
            eligibility = String(d.get("eligibility"));
          start(() =>
            save(
              "CATEGORY",
              {
                ...reviewed(d),
                code,
                version: c?.version || 0,
                name: String(d.get("name")),
                payrollCode: String(d.get("payrollCode")),
                active: d.get("active") === "on",
                eligibility,
                eligibleUserIds: eligibility === "ALL_ACTIVE" ? [] : d.getAll("users").map(String),
              },
              f,
            ),
          );
        }}
      >
        <label>
          Category name
          <input
            name="name"
            required
            minLength={2}
            maxLength={80}
            defaultValue={c?.name || label[code]}
          />
        </label>
        <label>
          Payroll export code
          <input
            name="payrollCode"
            required
            pattern="[A-Za-z0-9._-]+"
            maxLength={40}
            defaultValue={c?.payrollCode || code}
          />
        </label>
        <label>
          Employee eligibility
          <select
            name="eligibility"
            defaultValue={c?.eligibility || "ALL_ACTIVE"}
            aria-label="Employee eligibility"
          >
            <option value="ALL_ACTIVE">All active employees</option>
            <option value="SELECTED">Selected employees</option>
          </select>
        </label>
        {users("Selected category employees", c?.eligibleUserIds)}
        <label className="billing-check">
          <input type="checkbox" name="active" defaultChecked={c?.active ?? true} />
          Category active for new requests
        </label>
        <Review />
        <button className="button primary" disabled={busy}>
          Save category version
        </button>
      </form>
    );
  }
  function holidayForm(h: W["holidays"][number] | null) {
    return (
      <form
        key={h?.id || "new"}
        className="billing-form"
        onChange={() => setDirty(true)}
        onSubmit={(e) => {
          e.preventDefault();
          const f = e.currentTarget,
            d = new FormData(f);
          start(() =>
            save(
              "HOLIDAY",
              {
                ...reviewed(d),
                calendarCode: String(d.get("calendarCode")),
                day: String(d.get("day")),
                version: h?.version || 0,
                name: String(d.get("name")),
                active: d.get("active") === "on",
                defaultMinutes: Number(d.get("minutes")),
                eligibleUserIds: d.getAll("users").map(String),
              },
              f,
            ),
          );
        }}
      >
        <label>
          Holiday calendar code
          <input
            name="calendarCode"
            required
            maxLength={30}
            defaultValue={h?.calendarCode || "CLINIC"}
            readOnly={!!h}
          />
        </label>
        <label>
          Holiday date
          <input
            name="day"
            type="date"
            required
            defaultValue={h?.day || w.defaultDay}
            readOnly={!!h}
          />
        </label>
        <label>
          Holiday name
          <input name="name" required minLength={2} maxLength={80} defaultValue={h?.name || ""} />
        </label>
        <label>
          Suggested credit minutes
          <input
            name="minutes"
            type="number"
            min={1}
            max={1440}
            step={1}
            required
            defaultValue={h?.defaultMinutes || 480}
          />
        </label>
        {users("Selected holiday employees (none means all active)", h?.eligibleUserIds)}
        <label className="billing-check">
          <input name="active" type="checkbox" defaultChecked={h?.active ?? true} />
          Holiday active
        </label>
        <p>
          This creates a calendar definition only. Suggested minutes never insert paid hours
          automatically.
        </p>
        <Review />
        <button className="button primary" disabled={busy}>
          Save holiday version
        </button>
      </form>
    );
  }
  function decision(e: W["entries"][number], kind: string, text: string) {
    return (
      <form
        key={e.id + kind}
        className="billing-form"
        onChange={() => setDirty(true)}
        onSubmit={(event) => {
          event.preventDefault();
          const f = event.currentTarget,
            d = new FormData(f);
          start(() => save("DECIDE", { ...reviewed(d), entryId: e.id, kind }, f));
        }}
      >
        <Review />
        <button disabled={busy} className="button primary">
          {text}
        </button>
      </form>
    );
  }
  return (
    <>
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {w.manager && (
        <section className="card padded">
          <h2>Employee pay-time review</h2>
          <form className="billing-actions" action={base} data-workspace-navigation>
            <label>
              Employee
              <select name="employee" defaultValue={w.userId} aria-label="Employee">
                {w.employees.map((e) => (
                  <option key={e.id} value={e.userId!}>
                    {e.displayName}
                  </option>
                ))}
              </select>
            </label>
            <button className="button secondary">Open employee</button>
          </form>
          <p>
            {w.employeeName} · another manager must decide your own entries. Clock and timekeeping
            permissions remain separate from clinical access.
          </p>
        </section>
      )}
      <OvertimePolicy key={w.userId + ":" + w.policies.length} w={w} />
      <section className="card padded">
        <h2>Separate hours, clear evidence</h2>
        <p>
          Holiday, sick and PTO entries are paid non-worked hours. Unpaid leave stays separate.
          Holiday premiums annotate actual worked intervals and never add worked hours a second
          time. Dollar pay is not calculated; weekly overtime uses the separately reviewed policy
          above.
        </p>
        <p>
          <strong>Leave balances: untracked.</strong> No zero balance or accrual entitlement is
          assumed. Staffing leave requests provide supporting links only; they do not create hour
          credits.
        </p>
        <div className="billing-actions">
          <Link href={w.manager ? `/timekeeping?employee=${w.userId}` : "/timesheets"}>
            Review timesheet totals
          </Link>
          {!w.manager && w.canManage && (
            <Link href="/timekeeping/pay-time">Manager categories & calendar</Link>
          )}
        </div>
        {w.issues.length > 0 && (
          <details open>
            <summary>Current entry exceptions ({w.issues.length})</summary>
            <ul>
              {w.issues.map((i, n) => (
                <li key={n}>
                  {i.code} · {i.message}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>
      <section className="card padded">
        <h2>Request leave or holiday time</h2>
        {!w.eligibleCategories.length ? (
          <p>
            Your manager must configure a current category and your eligibility before you can
            request time.
          </p>
        ) : (
          <details open={!w.manager && w.entryCount === 0}>
            <summary>Propose an hours entry</summary>
            <form
              key={w.basisFingerprint + nonce}
              className="billing-form"
              onChange={() => setDirty(true)}
              onSubmit={(e) => {
                e.preventDefault();
                const f = e.currentTarget,
                  d = new FormData(f);
                start(() =>
                  save(
                    "ENTRY",
                    {
                      ...reviewed(d),
                      mode: "ENTRY",
                      userId: w.userId,
                      supersedesId: supersedes,
                      categoryId,
                      locationId: location,
                      timezone: w.timezone,
                      startedAt: startAt,
                      endedAt: endAt,
                      holidayId: needsHoliday ? holiday : "",
                      leaveId: needsHoliday ? "" : leave,
                      workedSourceKey: premium ? worked : "",
                      basisFingerprint: w.basisFingerprint,
                    },
                    f,
                  ),
                );
              }}
            >
              <label>
                Entry to replace
                <select
                  value={supersedes}
                  onChange={(e) => {
                    setSupersedes(e.target.value);
                    const a = w.latest.find((a) => a.id === e.target.value);
                    if (a) {
                      setCategory(w.eligibleCategories.find((c) => c.code === a.code)?.id || "");
                      setStart(local(a.startedAt));
                      setEnd(local(a.endedAt));
                      setLocation(a.locationId);
                      setHoliday(a.holidayId || "");
                      setLeave(a.leaveId || "");
                      setWorked(a.workedSourceKey || "");
                    }
                  }}
                  aria-label="Entry to replace"
                >
                  <option value="">New entry</option>
                  {w.latest.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.day} · {label[e.code]} · {hours(e.minutes)}
                      {e.voided ? " · voided" : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Hour category
                <select
                  value={categoryId}
                  required
                  onChange={(e) => {
                    setCategory(e.target.value);
                    setHoliday("");
                    setLeave("");
                    setWorked("");
                  }}
                  aria-label="Hour category"
                >
                  <option value="">Choose a category</option>
                  {w.eligibleCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} · v{c.version}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Entry location
                <select
                  value={location}
                  required
                  onChange={(e) => setLocation(e.target.value)}
                  aria-label="Entry location"
                >
                  <option value="">Choose a location</option>
                  {w.locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </label>
              {needsHoliday && (
                <label>
                  Recognized holiday
                  <select
                    value={holiday}
                    required
                    onChange={(e) => setHoliday(e.target.value)}
                    aria-label="Recognized holiday"
                  >
                    <option value="">Choose a holiday</option>
                    {w.eligibleHolidays.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.day} · {h.name} · {h.calendarCode} · suggested {hours(h.defaultMinutes)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {premium ? (
                <label>
                  Worked shift for premium
                  <select
                    value={worked}
                    required
                    onChange={(e) => setWorked(e.target.value)}
                    aria-label="Worked shift for premium"
                  >
                    <option value="">Choose completed worked time</option>
                    {w.worked.map((r) => (
                      <option key={r.sourceKey} value={r.sourceKey}>
                        {stamp(r.startedAt)} · {r.locationName}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                !needsHoliday && (
                  <label>
                    Supporting approved staffing leave (optional)
                    <select
                      value={leave}
                      onChange={(e) => setLeave(e.target.value)}
                      aria-label="Supporting approved staffing leave"
                    >
                      <option value="">No linked leave</option>
                      {w.leaves.map((l) => (
                        <option key={l.id} value={l.id}>
                          {stamp(l.startsAt)} – {stamp(l.endsAt)} · v{l.version}
                        </option>
                      ))}
                    </select>
                  </label>
                )
              )}
              <label className="billing-check">
                <input
                  type="checkbox"
                  checked={precise}
                  onChange={(e) => {
                    setPrecise(e.target.checked);
                    setStart("");
                    setEnd("");
                  }}
                />
                Use explicit UTC-offset timestamps for a repeated clock-change hour
              </label>
              {precise && (
                <p>
                  For example: 2026-11-01T01:30:00-06:00. Entries use whole minutes and must fit one
                  clinic date.
                </p>
              )}
              <div className="staff-time-fields">
                <label>
                  Entry start
                  <input
                    type={precise ? "text" : "datetime-local"}
                    value={startAt}
                    required
                    onChange={(e) => setStart(e.target.value)}
                  />
                </label>
                <label>
                  Entry end
                  <input
                    type={precise ? "text" : "datetime-local"}
                    value={endAt}
                    required
                    onChange={(e) => setEnd(e.target.value)}
                  />
                </label>
              </div>
              <p>
                Choose the actual credited interval. Duration is calculated in whole minutes;
                multi-day leave must be split into daily entries. Premium intervals must exclude
                recorded breaks.
              </p>
              <Review />
              <button className="button primary" disabled={busy}>
                Submit hours entry
              </button>
            </form>
          </details>
        )}
      </section>
      <section className="card padded">
        <h2>Hour entries & decisions</h2>
        {w.entries.map((e) => (
          <article className="timekeeping-record" key={e.id}>
            <h3>
              {e.voided ? (e.state === "REQUESTED" ? "VOID REQUEST" : "VOID") : label[e.code]} ·{" "}
              {e.state}
              {e.acknowledged ? " · acknowledged" : ""}
            </h3>
            <p>
              {stamp(e.startedAt)} – {stamp(e.endedAt)} · {e.voided ? "void of " : ""}
              {hours(e.minutes)} · {e.locationName}
            </p>
            <p>
              {e.actorName} · {stamp(e.createdAt)} · {e.reason}
            </p>
            <p>
              Recorded category v{e.configSnapshot.category.version} · export code{" "}
              {e.configSnapshot.category.payrollCode}
              {e.configSnapshot.holiday &&
                ` · ${e.configSnapshot.holiday.name} (${e.configSnapshot.holiday.calendarCode} v${e.configSnapshot.holiday.version})`}
              {e.leaveId && " · linked staffing leave"}
              {e.supersedesId && " · replaces an earlier approved record"}
            </p>
            {e.state === "APPROVED" && !w.latest.some((a) => a.id === e.id) && (
              <p>Superseded by an approved revision; this earlier credit is not counted again.</p>
            )}
            {e.stale && (
              <p className="notice">
                Source or configuration changed. Reject/withdraw this request and propose fresh
                evidence.
              </p>
            )}
            <details>
              <summary>Decision history</summary>
              {e.events.map((ev) => (
                <p key={ev.id}>
                  {ev.kind} · {ev.actorName} · {stamp(ev.createdAt)}
                  <br />
                  {ev.reason}
                </p>
              ))}
            </details>
            {w.manager && !own && e.state === "REQUESTED" && (
              <details>
                <summary>Review hours entry</summary>
                {!e.stale && decision(e, "APPROVED", "Approve hours entry")}
                {decision(e, "REJECTED", "Reject hours entry")}
              </details>
            )}
            {own && e.state === "REQUESTED" && decision(e, "WITHDRAWN", "Withdraw hours request")}
            {own &&
              e.state === "APPROVED" &&
              !e.acknowledged &&
              decision(e, "ACKNOWLEDGED", "Acknowledge approved hours entry")}
            {w.latest.some((a) => a.id === e.id) && !e.voided && (
              <details>
                <summary>Request an attributed void</summary>
                <p>
                  A void requires independent manager approval and employee acknowledgement. Reopen
                  approved timesheets before approving changes to their hours.
                </p>
                <form
                  className="billing-form"
                  onChange={() => setDirty(true)}
                  onSubmit={(event) => {
                    event.preventDefault();
                    const f = event.currentTarget,
                      d = new FormData(f);
                    start(() =>
                      save(
                        "ENTRY",
                        {
                          ...reviewed(d),
                          mode: "VOID",
                          userId: w.userId,
                          supersedesId: e.id,
                          basisFingerprint: w.basisFingerprint,
                        },
                        f,
                      ),
                    );
                  }}
                >
                  <Review />
                  <button className="button secondary" disabled={busy}>
                    Request void
                  </button>
                </form>
              </details>
            )}
          </article>
        ))}
        {!w.entries.length && <p>No hour entries recorded.</p>}
        {pager("page", w.entryPage, w.entryCount)}
      </section>
      {w.manager && (
        <section className="card padded">
          <h2>Pay categories & employee eligibility</h2>
          <p>
            New versions apply to new requests. Approved entries preserve their recorded names,
            eligibility review and export mappings.
          </p>
          {!w.categories.length && (
            <form
              className="billing-form"
              onChange={() => setDirty(true)}
              onSubmit={(e) => {
                e.preventDefault();
                const f = e.currentTarget,
                  d = new FormData(f);
                start(() => save("SETUP", reviewed(d), f));
              }}
            >
              <p>
                Adopt editable demo categories for holiday, sick, PTO, unpaid leave and holiday-work
                premium designations. This creates no credits or pay policy.
              </p>
              <Review />
              <button className="button primary" disabled={busy}>
                Adopt demo hour categories
              </button>
            </form>
          )}
          {payCodes.map((code) => {
            const c = w.categories.find((c) => c.code === code);
            return (
              <details key={c?.id || code}>
                <summary>
                  {c?.name || label[code]} ·{" "}
                  {c ? `v${c.version}${!c.active ? " · inactive" : ""}` : "not configured"}
                </summary>
                {c && (
                  <p>
                    Saved by {c.actorName} · {stamp(c.createdAt)} · {c.reason}
                  </p>
                )}
                {categoryForm(c || null, code)}
              </details>
            );
          })}
        </section>
      )}
      <section className="card padded">
        <h2>Holiday calendars</h2>
        {w.manager && (
          <details>
            <summary>Add a holiday date</summary>
            {holidayForm(null)}
          </details>
        )}
        {w.holidays.map((h) => (
          <details key={h.id}>
            <summary>
              {h.day} · {h.name} · {h.calendarCode} v{h.version}
              {!h.active ? " · inactive" : ""}
            </summary>
            <p>Suggested credit {hours(h.defaultMinutes)}. No hours are inserted automatically.</p>
            {w.manager && (
              <>
                <p>
                  Saved by {h.actorName} · {stamp(h.createdAt)} · {h.reason}
                </p>
                {holidayForm(h)}
              </>
            )}
          </details>
        ))}
        {!w.holidays.length && <p>No eligible holiday dates configured.</p>}
        {pager("holidayPage", w.holidayPage, w.holidayCount)}
      </section>
    </>
  );
}
