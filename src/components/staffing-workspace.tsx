"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { formatInTimeZone } from "date-fns-tz";
import type { StaffingWorkspace as W } from "@/lib/staffing/service";
import { staffingAction } from "@/app/staffing-actions";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
function Editor({ kind, w, id }: { kind: "PROFILE" | "FUNCTION" | "COVERAGE"; w: W; id?: string }) {
  const profile = w.profiles.find((s) => s.id === id),
    fn = w.functions.find((f) => f.id === id),
    assignment = w.roster.find((a) => a.id === id);
  const initial = kind === "PROFILE" ? profile : kind === "FUNCTION" ? fn : assignment;
  const [version, setVersion] = useState(initial?.version || 0),
    [dirty, setDirty] = useState(false),
    [pending, setPending] = useState(false),
    [message, setMessage] = useState("");
  const router = useRouter(),
    retry = useRef({ body: "", key: "" });
  useUnsavedPatientChanges(dirty);
  const stale = version !== (initial?.version || 0);
  const local = (s: string) => formatInTimeZone(new Date(s), w.timezone, "yyyy-MM-dd'T'HH:mm");
  return (
    <form
      className="billing-stack"
      onChange={() => setDirty(true)}
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget,
          d = new FormData(form),
          get = (k: string) => String(d.get(k) || "");
        const input = {
          kind,
          ...(id ? { id } : {}),
          version,
          reason: get("reason"),
          ...(kind === "PROFILE"
            ? {
                displayName: get("displayName"),
                userId: profile?.userId ?? (get("userId") || null),
                active: d.has("active"),
                functionIds: d.getAll("functions").map(String),
                locationIds: d.getAll("locations").map(String),
              }
            : kind === "FUNCTION"
              ? { name: get("name"), active: d.has("active") }
              : {
                  staffId: get("staffId"),
                  functionId: get("functionId"),
                  locationId: get("locationId"),
                  start: get("start"),
                  end: get("end"),
                  cancelled: d.has("cancelled"),
                }),
        };
        const body = JSON.stringify(input);
        if (retry.current.body !== body) retry.current = { body, key: crypto.randomUUID() };
        setPending(true);
        setMessage("");
        try {
          const r = await staffingAction({ ...input, operationKey: retry.current.key });
          if (!r.ok) {
            setMessage(r.error);
            return;
          }
          setDirty(false);
          if (id) setVersion(version + 1);
          setMessage("Staffing saved.");
          if (!id) form.reset();
          router.refresh();
        } catch {
          setMessage("Unable to save. Your draft is kept; retry when connected.");
        } finally {
          setPending(false);
        }
      }}
    >
      {stale && (
        <p role="alert">
          This record changed. Your draft is kept. Refresh the page before editing again.
        </p>
      )}
      {message && (
        <p role="status" className="notice">
          {message}
        </p>
      )}
      <fieldset disabled={pending || stale} className="staff-fields">
        {kind === "PROFILE" && (
          <>
            <label>
              Work display name
              <input
                name="displayName"
                defaultValue={profile?.displayName}
                required
                minLength={2}
                maxLength={100}
              />
            </label>
            <label>
              Linked account
              <select
                aria-label="Linked account"
                name="userId"
                defaultValue={profile?.userId || ""}
                disabled={!!id}
              >
                <option value="">No login account</option>
                {w.accounts.map((a) => (
                  <option value={a.userId} key={a.userId}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            <small>
              Link an account for My coverage. Employment and job functions do not grant or revoke
              application access. The account link is permanent.
            </small>
            <fieldset>
              <legend>Job functions</legend>
              {w.functions.map((f) => (
                <label className="billing-check" key={f.id}>
                  <input
                    type="checkbox"
                    name="functions"
                    value={f.id}
                    defaultChecked={profile?.functionIds.includes(f.id)}
                  />
                  {f.name}
                  {!f.active ? " · inactive" : ""}
                </label>
              ))}
            </fieldset>
            <fieldset>
              <legend>Locations</legend>
              {w.locations.map((l) => (
                <label className="billing-check" key={l.id}>
                  <input
                    type="checkbox"
                    name="locations"
                    value={l.id}
                    defaultChecked={profile?.locationIds.includes(l.id)}
                  />
                  {l.name}
                </label>
              ))}
            </fieldset>
          </>
        )}
        {kind === "FUNCTION" && (
          <label>
            Function name
            <input name="name" defaultValue={fn?.name} required minLength={2} maxLength={80} />
          </label>
        )}
        {kind !== "COVERAGE" ? (
          <label className="billing-check">
            <input
              name="active"
              type="checkbox"
              defaultChecked={(kind === "PROFILE" ? profile?.active : fn?.active) ?? true}
            />
            Active {kind === "PROFILE" ? "employment" : "job function"}
          </label>
        ) : (
          <>
            <label>
              Staff member
              <select
                aria-label="Staff member"
                name="staffId"
                defaultValue={assignment?.staffId}
                required
              >
                <option value="">Choose staff</option>
                {w.profiles
                  .filter((s) => s.eligible || s.id === assignment?.staffId)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.displayName}
                      {!s.eligible ? " · needs review" : ""}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Duty
              <select
                aria-label="Duty"
                name="functionId"
                defaultValue={assignment?.functionId}
                required
              >
                <option value="">Choose duty</option>
                {w.functions.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                    {!f.active ? " · inactive" : ""}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Coverage location
              <select
                aria-label="Coverage location"
                name="locationId"
                defaultValue={assignment?.locationId || w.location}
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
            <div className="staff-time-fields">
              <label>
                Coverage starts
                <input
                  type="datetime-local"
                  name="start"
                  defaultValue={assignment ? local(assignment.startsAt) : w.date + "T09:00"}
                  required
                />
              </label>
              <label>
                Coverage ends
                <input
                  type="datetime-local"
                  name="end"
                  defaultValue={assignment ? local(assignment.endsAt) : w.date + "T17:00"}
                  required
                />
              </label>
            </div>
            {id && (
              <label className="billing-check">
                <input name="cancelled" type="checkbox" defaultChecked={assignment?.cancelled} />
                Cancelled assignment
              </label>
            )}
            <small>
              Times use {w.timezone}. Staff must be eligible for the duty and location. Overlapping
              assignments are rejected across all locations.
            </small>
          </>
        )}
        <label>
          Change reason
          <textarea
            name="reason"
            required
            minLength={3}
            maxLength={500}
            aria-label={`${kind.toLowerCase()} change reason`}
          />
        </label>
        <button className="button primary" type="submit">
          {pending
            ? "Saving…"
            : kind === "PROFILE"
              ? "Save staff profile"
              : kind === "FUNCTION"
                ? "Save job function"
                : "Save coverage"}
        </button>
      </fieldset>
    </form>
  );
}
export function StaffingWorkspace({ w }: { w: W }) {
  const selected = w.profiles.find((s) => s.id === w.selectedId),
    router = useRouter();
  const params = (patch: Record<string, string>) =>
    "/staff?" +
    new URLSearchParams({
      date: w.date,
      location: w.location,
      scope: w.scope,
      q: w.search,
      inactive: w.includeInactive ? "yes" : "",
      cancelled: w.includeCancelled ? "yes" : "",
      ...(w.historyId ? { history: w.historyId } : {}),
      ...patch,
    });
  const paging = (label: string, p: number, count: number, key: string) => (
    <nav className="billing-actions" aria-label={label}>
      <span>
        Page {p} · {count} records
      </span>
      {p > 1 && (
        <Link href={params({ [key]: String(p - 1), ...(selected ? { staff: selected.id } : {}) })}>
          Previous
        </Link>
      )}
      {p * 20 < count && (
        <Link href={params({ [key]: String(p + 1), ...(selected ? { staff: selected.id } : {}) })}>
          Next
        </Link>
      )}
    </nav>
  );
  return (
    <div className="billing-stack">
      <form className="card padded work-filters" data-workspace-navigation="true">
        <label>
          Coverage date
          <input type="date" name="date" defaultValue={w.date} required />
        </label>
        <label>
          Location
          <select aria-label="Location" name="location" defaultValue={w.location}>
            <option value="">All locations</option>
            {w.locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Coverage view
          <select aria-label="Coverage view" name="scope" defaultValue={w.scope}>
            <option value="TEAM">Team coverage</option>
            <option value="MINE">My coverage</option>
          </select>
        </label>
        <label className="billing-check">
          <input type="checkbox" name="cancelled" value="yes" defaultChecked={w.includeCancelled} />
          Include cancelled
        </label>
        <button className="button secondary">Show coverage</button>
        <Link href="/staff">Today</Link>
      </form>
      <p className="notice">
        <Link href={`/staff/coverage?date=${w.date}&location=${w.location}`}>
          Coverage & handoffs
        </Link>{" "}
        · {w.capacity.warnings.length} target gaps · {w.capacity.breakIssueCount} breaks to review.{" "}
        {w.capacity.targetCount === 0
          ? "No active coverage target for this date and location."
          : ""}
      </p>
      <section className="card padded">
        <h2>Daily coverage · {w.date}</h2>
        <p className="muted">
          Manually assigned coverage in {w.timezone}. An assignment does not indicate clocked
          attendance or change appointment availability.
        </p>
        {w.unassigned.length > 0 && (
          <p className="notice">
            No active assignment recorded for: {w.unassigned.join(", ")}. This checks the selected
            day and location, not every hour of coverage.
          </p>
        )}
        {!w.roster.length && <p>No assignments match this view.</p>}
        {w.roster.map((a) => {
          const s = w.profiles.find((s) => s.id === a.staffId);
          return (
            <article className="work-row" key={a.id}>
              <div>
                <strong>{s?.displayName}</strong>
                {s?.self && <span> · You</span>}
                <p>
                  {w.functions.find((f) => f.id === a.functionId)?.name} ·{" "}
                  {w.locations.find((l) => l.id === a.locationId)?.name}
                </p>
                <p>
                  {formatInTimeZone(new Date(a.startsAt), w.timezone, "MMM d, h:mm a")} –{" "}
                  {formatInTimeZone(new Date(a.endsAt), w.timezone, "MMM d, h:mm a")}
                  {a.cancelled
                    ? " · Cancelled"
                    : a.needsReview
                      ? " · Needs review: eligibility, leave or availability changed"
                      : ""}
                </p>
                <small>
                  Updated by {a.actorName} ·{" "}
                  {formatInTimeZone(new Date(a.updatedAt), w.timezone, "MMM d, h:mm a")}
                </small>
              </div>
              {a.pendingLeave && <small>Leave request pending</small>}
              {a.rosterId ? (
                <Link href={`/staff/planning?week=${w.date}`}>
                  Published roster · edit in weekly planner
                </Link>
              ) : (
                w.manager && (
                  <details className="staff-edit">
                    <summary>Edit coverage</summary>
                    <p>
                      <Link href={params({ history: a.id, historyPage: "1" })}>
                        Coverage change history
                      </Link>
                    </p>
                    <Editor kind="COVERAGE" w={w} id={a.id} key={a.id} />
                  </details>
                )
              )}
            </article>
          );
        })}
        {paging("Coverage pages", w.rosterPage, w.rosterCount, "rosterPage")}
        {w.manager && (
          <details>
            <summary>Add coverage assignment</summary>
            <Editor kind="COVERAGE" w={w} key={w.date + w.location} />
          </details>
        )}
      </section>
      <section className="card padded">
        <h2>Staff directory</h2>
        <form className="work-filters" data-workspace-navigation="true">
          <input type="hidden" name="date" value={w.date} />
          <label>
            Staff name
            <input name="q" defaultValue={w.search} maxLength={100} />
          </label>
          <label className="billing-check">
            <input type="checkbox" name="inactive" value="yes" defaultChecked={w.includeInactive} />
            Include inactive employment
          </label>
          <button className="button secondary">Search staff</button>
        </form>
        {!w.directoryIds.length && (
          <p>
            No staff profiles match.{" "}
            {w.manager
              ? "Add a profile to begin; login accounts are optional."
              : "A practice manager can add staff profiles."}
          </p>
        )}
        {w.directoryIds.map((id) => {
          const s = w.profiles.find((s) => s.id === id)!;
          return (
            <article className="work-row" key={id}>
              <div>
                <Link href={params({ staff: id, history: id, historyPage: "1" })}>
                  <strong>{s.displayName}</strong>
                </Link>
                {s.self && " · You"}
                <p>
                  {s.active ? "Active employment" : "Inactive employment"}
                  {s.active && !s.eligible ? " · Linked account inactive; review coverage" : ""}
                </p>
                <small>
                  {s.functionIds
                    .map((id) => w.functions.find((f) => f.id === id)?.name)
                    .filter(Boolean)
                    .join(", ") || "No job functions"}{" "}
                  ·{" "}
                  {s.locationIds
                    .map((id) => w.locations.find((l) => l.id === id)?.name)
                    .filter(Boolean)
                    .join(", ") || "No locations"}
                </small>
              </div>
            </article>
          );
        })}
        {paging("Staff pages", w.page, w.directoryCount, "page")}
        {w.manager && (
          <details>
            <summary>Add staff profile</summary>
            <Editor kind="PROFILE" w={w} />
          </details>
        )}
      </section>
      {selected && (
        <section className="card padded">
          <h2>{selected.self ? "Your staff profile" : selected.displayName}</h2>
          <p>
            Last updated by {selected.actorName} ·{" "}
            {formatInTimeZone(new Date(selected.updatedAt), w.timezone, "MMM d, yyyy h:mm a")}
          </p>
          {w.manager ? (
            <Editor kind="PROFILE" w={w} id={selected.id} key={selected.id} />
          ) : (
            <p>
              {selected.displayName} ·{" "}
              {selected.active ? "Active employment" : "Inactive employment"}. Contact a practice
              manager for changes.
            </p>
          )}
        </section>
      )}
      {w.manager && w.historyId && (
        <section className="card padded">
          <h2>Staffing change history</h2>
          {w.events.map((e) => (
            <article className="work-row" key={e.id}>
              <div>
                <strong>{e.actorName}</strong> ·{" "}
                {formatInTimeZone(new Date(e.createdAt), w.timezone, "MMM d, yyyy h:mm a")}
                <p>{e.reason}</p>
                <details>
                  <summary>Recorded change</summary>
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
              </div>
            </article>
          ))}
          {paging("Staffing history pages", w.historyPage, w.eventCount, "historyPage")}
        </section>
      )}
      {w.manager && (
        <section className="card padded">
          <h2>Job functions</h2>
          <p className="muted">
            Configure coverage duties. Job functions never change login permissions.
          </p>
          {w.functions.map((f) => (
            <details key={f.id}>
              <summary>
                {f.name}
                {!f.active ? " · inactive" : ""}
              </summary>
              <p>
                <Link href={params({ history: f.id, historyPage: "1" })}>
                  Function change history
                </Link>
              </p>
              <Editor kind="FUNCTION" w={w} id={f.id} />
            </details>
          ))}
          <details>
            <summary>Add job function</summary>
            <Editor kind="FUNCTION" w={w} />
          </details>
        </section>
      )}
      <button className="button secondary" onClick={() => router.refresh()}>
        Refresh coverage
      </button>
    </div>
  );
}
