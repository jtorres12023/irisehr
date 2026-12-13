"use client";
import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { formatInTimeZone } from "date-fns-tz";
import { shiftDay, period } from "@/lib/scheduling/calendar";
import type { PlanningWorkspace as W } from "@/lib/staffing/planning-service";
import type { PlannedShift } from "@/lib/staffing/planning-contract";
import { planningAction } from "@/app/staffing-actions";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
function useMutation() {
  const [pending, setPending] = useState(false),
    [message, setMessage] = useState("");
  const retry = useRef({ body: "", key: "" }),
    router = useRouter();
  async function save(input: Record<string, unknown>) {
    const body = JSON.stringify(input);
    if (retry.current.body !== body) retry.current = { body, key: crypto.randomUUID() };
    setPending(true);
    setMessage("");
    try {
      const r = await planningAction({ ...input, operationKey: retry.current.key });
      if (!r.ok) {
        setMessage(r.error);
        return null;
      }
      setMessage("Planning saved.");
      router.refresh();
      return r;
    } catch {
      setMessage("Unable to save. Your draft is kept; retry when connected.");
      return null;
    } finally {
      setPending(false);
    }
  }
  return { pending, message, save };
}
const local = (value: string, tz: string) =>
  formatInTimeZone(new Date(value), tz, "yyyy-MM-dd'T'HH:mm");
const stamp = (value: string, tz: string) =>
  formatInTimeZone(new Date(value), tz, "MMM d, yyyy h:mm a");
function Choices({
  w,
  name,
  label,
  value,
  own = false,
}: {
  w: W;
  name: "staffId" | "functionId" | "locationId";
  label: string;
  value?: string;
  own?: boolean;
}) {
  const options =
    name === "staffId"
      ? w.profiles
          .filter((p) => !own || w.manager || p.self)
          .map((p) => ({ id: p.id, name: p.name + (p.active ? "" : " · inactive") }))
      : name === "functionId"
        ? w.functions.map((f) => ({ id: f.id, name: f.name + (f.active ? "" : " · inactive") }))
        : w.locations;
  return (
    <label>
      {label}
      <select name={name} aria-label={label} defaultValue={value || ""} required>
        <option value="">Choose {label.toLowerCase()}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  );
}
function PlanningForm({
  title,
  version = 0,
  existing = false,
  build,
  children,
  onSaved,
}: {
  title: string;
  version?: number;
  existing?: boolean;
  build: (d: FormData, version: number) => Record<string, unknown>;
  children: ReactNode;
  onSaved?: () => void;
}) {
  const [v, setV] = useState(version),
    [dirty, setDirty] = useState(false),
    m = useMutation();
  useUnsavedPatientChanges(dirty);
  return (
    <form
      className="billing-stack"
      onChange={() => setDirty(true)}
      onSubmit={async (e) => {
        e.preventDefault();
        const f = e.currentTarget,
          r = await m.save({ ...build(new FormData(f), v), version: v });
        if (r) {
          setDirty(false);
          if (existing) setV(r.version);
          else f.reset();
          onSaved?.();
        }
      }}
    >
      {m.message && (
        <p className="notice" role="status">
          {m.message}
        </p>
      )}
      {existing && version !== v && (
        <p role="alert">This record changed. Reload before editing; your draft is kept.</p>
      )}
      <fieldset className="staff-fields" disabled={m.pending || (existing && version !== v)}>
        {children}
        <label>
          Change reason
          <textarea
            aria-label={`${title} reason`}
            name="reason"
            minLength={3}
            maxLength={500}
            required
          />
        </label>
        <button className="button primary">{m.pending ? "Saving…" : title}</button>
      </fieldset>
    </form>
  );
}
function TemplateEditor({ w, t }: { w: W; t?: W["templates"][number] }) {
  return (
    <PlanningForm
      title="Save shift template"
      existing={!!t}
      version={t?.version}
      build={(d) => ({
        kind: "TEMPLATE",
        ...(t ? { id: t.id } : {}),
        name: String(d.get("name")),
        functionId: String(d.get("functionId")),
        locationId: String(d.get("locationId")),
        weekdays: d.getAll("days").map(Number),
        startTime: String(d.get("startTime")),
        endTime: String(d.get("endTime")),
        active: d.has("active"),
        reason: String(d.get("reason")),
      })}
    >
      <label>
        Template name
        <input name="name" defaultValue={t?.name} required minLength={2} maxLength={80} />
      </label>
      <Choices w={w} name="functionId" label="Template duty" value={t?.functionId} />
      <Choices w={w} name="locationId" label="Template location" value={t?.locationId} />
      <fieldset>
        <legend>Weekdays</legend>
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day, i) => (
          <label className="billing-check" key={day}>
            <input
              type="checkbox"
              name="days"
              value={i}
              defaultChecked={t ? t.weekdays.includes(i) : i < 5}
            />
            {day}
          </label>
        ))}
      </fieldset>
      <div className="staff-time-fields">
        <label>
          Template starts
          <input type="time" name="startTime" defaultValue={t?.startTime || "09:00"} required />
        </label>
        <label>
          Template ends
          <input type="time" name="endTime" defaultValue={t?.endTime || "17:00"} required />
        </label>
      </div>
      <small>An earlier end time means the shift ends the next day.</small>
      <label className="billing-check">
        <input type="checkbox" name="active" defaultChecked={t?.active ?? true} />
        Active template
      </label>
    </PlanningForm>
  );
}
function DraftEditor({ w }: { w: W }) {
  const [shifts, setShifts] = useState<PlannedShift[]>(w.draft),
    [version, setVersion] = useState(w.roster?.version || 0),
    [dirty, setDirty] = useState(false),
    [reviewToken, setReviewToken] = useState(""),
    [ackToken, setAckToken] = useState(""),
    [publicationReason, setPublicationReason] = useState(""),
    [publicationDirty, setPublicationDirty] = useState(false),
    m = useMutation();
  useUnsavedPatientChanges(dirty || publicationDirty);
  const token = (w.review?.fingerprint || "") + String(w.roster?.version),
    reviewed = reviewToken === token,
    ack = ackToken === token;
  const stale = version !== (w.roster?.version || 0),
    edit = (key: string, patch: Partial<PlannedShift>) => {
      setShifts((s) => s.map((a) => (a.key === key ? { ...a, ...patch } : a)));
      setDirty(true);
      setReviewToken("");
    };
  const person = (id: string) => w.profiles.find((p) => p.id === id)?.name || "Choose staff";
  return (
    <section className="card padded">
      <h2>Draft roster</h2>
      <p>Only managers see drafts. Saved edits take effect after publishing a revision.</p>
      {stale && <p role="alert">The roster changed. Reload before editing; your draft is kept.</p>}
      {m.message && (
        <p role="status" className="notice">
          {m.message}
        </p>
      )}
      <details>
        <summary>Add shifts</summary>
        <form
          className="staff-fields"
          onSubmit={(e) => {
            e.preventDefault();
            const d = new FormData(e.currentTarget),
              staffId = String(d.get("staffId")),
              template = w.templates.find((t) => t.id === d.get("template"));
            const added: PlannedShift[] = template
              ? template.weekdays.map((day) => {
                  const date = shiftDay(w.weekOn, day);
                  return {
                    key: crypto.randomUUID(),
                    staffId,
                    functionId: template.functionId,
                    locationId: template.locationId,
                    start: date + "T" + template.startTime,
                    end:
                      shiftDay(date, template.endTime < template.startTime ? 1 : 0) +
                      "T" +
                      template.endTime,
                  };
                })
              : [
                  {
                    key: crypto.randomUUID(),
                    staffId,
                    functionId: String(d.get("functionId")),
                    locationId: String(d.get("locationId")),
                    start: String(d.get("start")),
                    end: String(d.get("end")),
                  },
                ];
            setShifts((s) => [...s, ...added]);
            setDirty(true);
            setReviewToken("");
          }}
        >
          <Choices w={w} name="staffId" label="Shift staff" />
          <label>
            Apply template
            <select name="template" aria-label="Apply template">
              <option value="">Custom shift</option>
              {w.templates
                .filter((t) => t.active)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
            </select>
          </label>
          <p>
            Templates copy their weekdays, duty, location and times into this draft. Later template
            edits do not alter copied shifts.
          </p>
          <Choices
            w={w}
            name="functionId"
            label="Shift duty"
            value={w.functions.find((f) => f.active)?.id}
          />
          <Choices w={w} name="locationId" label="Shift location" value={w.locations[0]?.id} />
          <div className="staff-time-fields">
            <label>
              Shift starts
              <input
                name="start"
                type="datetime-local"
                defaultValue={w.weekOn + "T09:00"}
                required
              />
            </label>
            <label>
              Shift ends
              <input name="end" type="datetime-local" defaultValue={w.weekOn + "T17:00"} required />
            </label>
          </div>
          <button className="button secondary" disabled={stale || shifts.length >= 200}>
            Add to draft
          </button>
        </form>
      </details>
      {shifts.length === 0 && <p>No shifts in this draft.</p>}
      {shifts.map((a) => (
        <details key={a.key} className="planner-shift">
          <summary>
            {person(a.staffId)} · {a.start.replace("T", " ")} – {a.end.replace("T", " ")} ·{" "}
            {w.functions.find((f) => f.id === a.functionId)?.name} ·{" "}
            {w.locations.find((l) => l.id === a.locationId)?.name}
          </summary>
          <fieldset className="staff-fields" disabled={stale || m.pending}>
            {(
              [
                ["staffId", "Staff"],
                ["functionId", "Duty"],
                ["locationId", "Location"],
              ] as const
            ).map(([key, label]) => (
              <label key={key}>
                {label}
                <select
                  aria-label={label}
                  value={a[key]}
                  onChange={(e) => edit(a.key, { [key]: e.target.value })}
                >
                  {(key === "staffId"
                    ? w.profiles
                    : key === "functionId"
                      ? w.functions
                      : w.locations
                  ).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <div className="staff-time-fields">
              <label>
                Starts
                <input
                  type="datetime-local"
                  value={a.start}
                  onChange={(e) => edit(a.key, { start: e.target.value })}
                />
              </label>
              <label>
                Ends
                <input
                  type="datetime-local"
                  value={a.end}
                  onChange={(e) => edit(a.key, { end: e.target.value })}
                />
              </label>
            </div>
            <button
              className="button secondary"
              onClick={() => {
                setShifts((s) => s.filter((s) => s.key !== a.key));
                setDirty(true);
                setReviewToken("");
              }}
            >
              Remove draft shift
            </button>
          </fieldset>
        </details>
      ))}
      <form
        className="billing-stack"
        onChange={() => setDirty(true)}
        onSubmit={async (e) => {
          e.preventDefault();
          const r = await m.save({
            kind: "DRAFT",
            weekOn: w.weekOn,
            version,
            shifts,
            reason: String(new FormData(e.currentTarget).get("reason")),
          });
          if (r) {
            setVersion(r.version);
            setDirty(false);
            setReviewToken("");
          }
        }}
      >
        <label>
          Draft change reason
          <textarea
            name="reason"
            aria-label="Draft change reason"
            minLength={3}
            maxLength={500}
            required
          />
        </label>
        <button className="button secondary" disabled={stale || m.pending || shifts.length > 200}>
          Save draft roster
        </button>
      </form>
      {w.review && (
        <>
          <h3>Saved draft review</h3>
          {dirty && <p className="notice">Save local edits before reviewing or publishing.</p>}
          {!w.review.blockers.length && !w.review.warnings.length && (
            <p>No conflicts found in the saved draft.</p>
          )}
          {w.review.blockers.map((b, i) => (
            <p className="notice" key={"b" + i}>
              {b}
            </p>
          ))}
          {w.review.warnings.map((b, i) => (
            <p className="notice" key={"w" + i}>
              {b}
            </p>
          ))}
          <form
            className="billing-stack"
            key={w.review.fingerprint + String(w.roster?.version)}
            onSubmit={async (e) => {
              e.preventDefault();
              const reason = String(new FormData(e.currentTarget).get("reason"));
              const r = await m.save({
                kind: "PUBLISH",
                weekOn: w.weekOn,
                version: w.roster?.version || 0,
                sourceFingerprint: w.review!.fingerprint,
                reviewed,
                warningsAcknowledged: ack,
                reason,
              });
              if (r) {
                setVersion(r.version);
                setReviewToken("");
                setAckToken("");
                setPublicationDirty(false);
                setPublicationReason("");
              }
            }}
          >
            <label className="billing-check">
              <input
                type="checkbox"
                checked={reviewed}
                disabled={dirty || stale || m.pending}
                onChange={(e) => setReviewToken(e.target.checked ? token : "")}
                required
              />
              I reviewed the saved roster and current conflicts
            </label>
            <label className="billing-check">
              <input
                type="checkbox"
                checked={ack}
                disabled={dirty || stale || m.pending}
                onChange={(e) => setAckToken(e.target.checked ? token : "")}
              />
              I acknowledge pending leave requests
            </label>
            <label>
              Publication reason
              <textarea
                name="reason"
                aria-label="Publication reason"
                value={publicationReason}
                onChange={(e) => {
                  setPublicationReason(e.target.value);
                  setPublicationDirty(true);
                }}
                minLength={3}
                maxLength={500}
                required
              />
            </label>
            <button
              className="button primary"
              disabled={
                dirty ||
                stale ||
                m.pending ||
                !w.roster ||
                w.review.blockers.length > 0 ||
                !reviewed
              }
            >
              Publish roster revision
            </button>
          </form>
        </>
      )}
    </section>
  );
}
function LeaveDecision({ w, l }: { w: W; l: W["leave"][number] }) {
  const [fingerprint] = useState(l.review.fingerprint);
  return (
    <PlanningForm
      title="Record leave decision"
      existing
      version={l.version}
      build={(d) => ({
        kind: "LEAVE_DECISION",
        id: l.id,
        decision: String(d.get("decision")),
        reviewed: d.has("reviewed"),
        conflictsAcknowledged: d.has("ack"),
        sourceFingerprint: fingerprint,
        reason: String(d.get("reason")),
      })}
    >
      <p>
        {l.review.conflictCount} active coverage assignments overlap. Approval keeps those
        assignments and flags them for review.
      </p>
      {fingerprint !== l.review.fingerprint && (
        <p role="alert">
          Leave or coverage changed. Reload to review the current source before deciding.
        </p>
      )}
      <label>
        Decision
        <select name="decision" aria-label="Decision">
          {l.status === "REQUESTED" ? (
            <>
              {w.manager && (
                <>
                  <option value="APPROVED">Approve leave</option>
                  <option value="REJECTED">Reject leave</option>
                </>
              )}
              <option value="WITHDRAWN">Withdraw request</option>
            </>
          ) : (
            <option value="CANCELLED">Cancel approved leave</option>
          )}
        </select>
      </label>
      <label className="billing-check">
        <input name="reviewed" type="checkbox" required />I reviewed this request and affected
        coverage
      </label>
      <label className="billing-check">
        <input name="ack" type="checkbox" />I acknowledge coverage requires review after approval
      </label>
    </PlanningForm>
  );
}
export function ShiftPlanner({ w }: { w: W }) {
  const href = (patch: Record<string, string>) =>
    "/staff/planning?" +
    new URLSearchParams({
      week: w.weekOn,
      ...(w.manager && w.selectedStaff ? { staff: w.selectedStaff } : {}),
      leaveState: w.leaveState,
      ...(w.historyId ? { history: w.historyId } : {}),
      ...patch,
    });
  const pages = (label: string, p: number, count: number, key: string) => (
    <nav aria-label={label} className="billing-actions">
      <span>
        Page {p} · {count} records
      </span>
      {p > 1 && <Link href={href({ [key]: String(p - 1) })}>Previous</Link>}
      {p * 20 < count && <Link href={href({ [key]: String(p + 1) })}>Next</Link>}
    </nav>
  );
  return (
    <div className="billing-stack">
      <nav className="billing-actions" aria-label="Staff planning views">
        <a href="#published-roster">Published roster</a>
        {w.manager && <a href="#draft-roster">Draft & templates</a>}
        <a href="#staff-requests">Availability & leave</a>
      </nav>
      <form className="card padded work-filters" data-workspace-navigation="true">
        <label>
          Week containing
          <input type="date" name="week" defaultValue={w.weekOn} required />
        </label>
        {w.manager && (
          <label>
            Request staff filter
            <select aria-label="Request staff filter" name="staff" defaultValue={w.selectedStaff}>
              <option value="">All staff requests</option>
              {w.profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Leave status
          <select name="leaveState" aria-label="Leave status" defaultValue={w.leaveState}>
            <option value="">All requests</option>
            {["REQUESTED", "APPROVED", "REJECTED", "WITHDRAWN", "CANCELLED"].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <button className="button secondary">Show week</button>
        <Link href={href({ week: shiftDay(w.weekOn, -7) })}>Previous week</Link>
        <Link href={href({ week: shiftDay(w.weekOn, 7) })}>Next week</Link>
      </form>
      <section className="card padded" id="published-roster">
        <h2>Published weekly roster</h2>
        <p>
          Week of {w.weekOn} · {w.timezone}. Published shifts feed the daily coverage board; draft
          edits do not change them.
        </p>
        {w.currentWarnings.map((a) => (
          <p className="notice" key={a.id}>
            Current coverage needs review: {a.name} · {stamp(a.startsAt, w.timezone)}. Check staff
            eligibility and availability on the daily board.
          </p>
        ))}
        {w.published ? (
          <>
            <p>
              <strong>Published revision {w.published.revision}</strong> · {w.published.actorName} ·{" "}
              {stamp(w.published.createdAt, w.timezone)}
              {w.published.revision !== w.roster?.publishedRevision ? " · Historical revision" : ""}
            </p>
            <p className="muted">
              Shift times in this revision:{" "}
              {w.published.timezone || "Original timezone not recorded (legacy synthetic revision)"}
              .
            </p>
            {!w.published.shifts.length && <p>No shifts in this published revision.</p>}
            {period(w.weekOn, "week").days.map((day) => {
              const shifts = w.published!.shifts.filter((a) => a.start.startsWith(day));
              return (
                <div key={day} className="planner-day">
                  <h3>{day}</h3>
                  {shifts.length ? (
                    shifts.map((a) => (
                      <article key={a.key} className="work-row">
                        <div>
                          <strong>{a.staffName}</strong>
                          <p>
                            {a.start.slice(11)} –{" "}
                            {a.end.slice(0, 10) !== day ? a.end.replace("T", " ") : a.end.slice(11)}{" "}
                            · {a.functionName} · {a.locationName}
                          </p>
                        </div>
                      </article>
                    ))
                  ) : (
                    <p className="muted">No published shifts start this day.</p>
                  )}
                </div>
              );
            })}
          </>
        ) : (
          <p>No roster has been published for this week.</p>
        )}
        <details>
          <summary>Published revision history</summary>
          {w.publications.map((p) => (
            <p key={p.revision}>
              <Link href={href({ revision: String(p.revision) })}>Revision {p.revision}</Link> ·{" "}
              {p.actorName} · {stamp(p.createdAt, w.timezone)}
            </p>
          ))}
          {pages("Publication pages", w.publicationPage, w.publicationCount, "publicationPage")}
        </details>
        <details>
          <summary>Daily duties without recorded coverage</summary>
          <p>
            Uses current eligible manual and published assignments for all locations, rather than
            the selected historical revision. This does not assess every hour or staffing ratios.
          </p>
          {w.gaps.map((g) => (
            <p key={g.date}>
              <strong>{g.date}</strong> ·{" "}
              {g.duties.join(", ") || "All duties have at least one recorded assignment"}
            </p>
          ))}
        </details>
      </section>
      {w.manager && (
        <div className="billing-stack" id="draft-roster">
          <DraftEditor w={w} key={w.weekOn} />
          <section className="card padded">
            <h2>Shift templates</h2>
            {w.templates.map((t) => (
              <details key={t.id}>
                <summary>
                  {t.name}
                  {!t.active ? " · inactive" : ""}
                </summary>
                <p>
                  <Link href={href({ history: t.id, historyPage: "1" })}>
                    Template change history
                  </Link>
                </p>
                <TemplateEditor w={w} t={t} />
              </details>
            ))}
            <details>
              <summary>Add shift template</summary>
              <TemplateEditor w={w} />
            </details>
          </section>
        </div>
      )}
      <div id="staff-requests" className="billing-stack">
        <section className="card padded">
          <h2>{w.manager ? "Staff availability" : "Your availability"}</h2>
          <p>
            Availability applies to the selected week. Available intervals express a preference;
            time outside them remains unknown. Unavailable intervals block publication and new
            coverage, and flag existing coverage for review.
          </p>
          {w.availability.map((a) => (
            <article className="work-row" key={a.id}>
              <div>
                <strong>
                  {w.profiles.find((p) => p.id === a.staffId)?.name} · {a.kind}
                  {a.cancelled ? " · Cancelled" : ""}
                </strong>
                <p>
                  {stamp(a.startsAt, w.timezone)} – {stamp(a.endsAt, w.timezone)}
                </p>
                <small>
                  Updated by {a.actorName} · {a.affectedCoverage} overlapping coverage assignments
                </small>
                <p>
                  <Link href={href({ history: a.id, historyPage: "1" })}>
                    Availability change history
                  </Link>
                </p>
                <details>
                  <summary>Edit availability</summary>
                  <PlanningForm
                    title="Save availability"
                    existing
                    version={a.version}
                    build={(d) => ({
                      kind: "AVAILABILITY",
                      id: a.id,
                      staffId: a.staffId,
                      start: String(d.get("start")),
                      end: String(d.get("end")),
                      availability: String(d.get("availability")),
                      cancelled: d.has("cancelled"),
                      reason: String(d.get("reason")),
                    })}
                  >
                    <AvailabilityFields w={w} a={a} />
                  </PlanningForm>
                </details>
              </div>
            </article>
          ))}
          {pages("Availability pages", w.availabilityPage, w.availabilityCount, "availabilityPage")}
          {(w.manager || w.ownId) && (
            <details>
              <summary>Add availability</summary>
              <PlanningForm
                title="Save availability"
                build={(d) => ({
                  kind: "AVAILABILITY",
                  staffId: String(d.get("staffId")),
                  start: String(d.get("start")),
                  end: String(d.get("end")),
                  availability: String(d.get("availability")),
                  cancelled: false,
                  reason: String(d.get("reason")),
                })}
              >
                <Choices w={w} name="staffId" label="Availability staff" value={w.ownId} own />
                <AvailabilityFields w={w} />
              </PlanningForm>
            </details>
          )}
        </section>
        <section className="card padded">
          <h2>{w.manager ? "Leave requests" : "Your leave requests"}</h2>
          <p>
            Requests include all dates and use the staff/status filters above. Requested leave does
            not remove shifts. Approval and cancellation require explicit review. Keep notes to
            scheduling details; only the employee and managers can view them.
          </p>
          {w.leave.map((l) => (
            <article className="work-row" key={l.id}>
              <div className="planner-request">
                <strong>
                  {w.profiles.find((p) => p.id === l.staffId)?.name} · {l.status}
                </strong>
                <p>
                  {stamp(l.startsAt, w.timezone)} – {stamp(l.endsAt, w.timezone)}
                </p>
                <p>Request: {l.requestNote}</p>
                {l.decisionReason && <p>Decision: {l.decisionReason}</p>}
                <small>
                  Updated by {l.actorName} · {stamp(l.updatedAt, w.timezone)} ·{" "}
                  {l.review.conflictCount} overlapping assignments
                </small>
                <p>
                  <Link href={href({ history: l.id, historyPage: "1" })}>Leave change history</Link>
                </p>
                {(l.status === "REQUESTED" || (w.manager && l.status === "APPROVED")) && (
                  <details>
                    <summary>Review leave request</summary>
                    <LeaveDecision w={w} l={l} />
                  </details>
                )}
              </div>
            </article>
          ))}
          {!w.leave.length && <p>No leave requests match.</p>}
          {pages("Leave pages", w.leavePage, w.leaveCount, "leavePage")}
          {(w.manager || w.ownId) && (
            <details>
              <summary>Request leave</summary>
              <PlanningForm
                title="Submit leave request"
                build={(d) => ({
                  kind: "LEAVE_REQUEST",
                  staffId: String(d.get("staffId")),
                  start: String(d.get("start")),
                  end: String(d.get("end")),
                  note: String(d.get("note")),
                  reason: String(d.get("reason")),
                })}
              >
                <Choices w={w} name="staffId" label="Leave staff" value={w.ownId} own />
                <div className="staff-time-fields">
                  <label>
                    Leave starts
                    <input
                      type="datetime-local"
                      name="start"
                      defaultValue={w.weekOn + "T09:00"}
                      required
                    />
                  </label>
                  <label>
                    Leave ends
                    <input
                      type="datetime-local"
                      name="end"
                      defaultValue={w.weekOn + "T17:00"}
                      required
                    />
                  </label>
                </div>
                <label>
                  Scheduling note
                  <textarea
                    name="note"
                    aria-label="Scheduling note"
                    required
                    minLength={3}
                    maxLength={500}
                  />
                </label>
              </PlanningForm>
            </details>
          )}
          {!w.manager && !w.ownId && (
            <p>A manager must link a staff profile before you can submit availability or leave.</p>
          )}
        </section>
      </div>
      {w.historyId && (
        <section className="card padded">
          <h2>Planning change history</h2>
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
          {pages("Planning history pages", w.historyPage, w.historyCount, "historyPage")}
        </section>
      )}
    </div>
  );
}
function AvailabilityFields({ w, a }: { w: W; a?: W["availability"][number] }) {
  return (
    <>
      <label>
        Availability type
        <select
          name="availability"
          aria-label="Availability type"
          defaultValue={a?.kind || "UNAVAILABLE"}
        >
          <option value="UNAVAILABLE">Unavailable</option>
          <option value="AVAILABLE">Available preference</option>
        </select>
      </label>
      <div className="staff-time-fields">
        <label>
          Availability starts
          <input
            type="datetime-local"
            name="start"
            defaultValue={a ? local(a.startsAt, w.timezone) : w.weekOn + "T09:00"}
            required
          />
        </label>
        <label>
          Availability ends
          <input
            type="datetime-local"
            name="end"
            defaultValue={a ? local(a.endsAt, w.timezone) : w.weekOn + "T17:00"}
            required
          />
        </label>
      </div>
      {a && (
        <label className="billing-check">
          <input type="checkbox" name="cancelled" defaultChecked={a.cancelled} />
          Cancel availability record
        </label>
      )}
    </>
  );
}
