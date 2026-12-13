"use client";
import Link from "next/link";
import {
  useState,
  useRef,
  useEffect,
  useContext,
  createContext,
  useTransition,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { formatInTimeZone } from "date-fns-tz";
import type { CapacityWorkspace as W } from "@/lib/staffing/capacity-service";
import { capacityAction } from "@/app/staffing-actions";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
const CoverageMutation = createContext<{
  execute: (input: Record<string, unknown>) => ReturnType<typeof capacityAction>;
} | null>(null);
const stamp = (s: string, tz: string) => formatInTimeZone(new Date(s), tz, "MMM d, h:mm a");
const local = (s: string, tz: string) => formatInTimeZone(new Date(s), tz, "yyyy-MM-dd'T'HH:mm");
function useSave() {
  const [pending, setPending] = useState(false),
    [message, setMessage] = useState("");
  const retry = useRef({ body: "", key: "" }),
    mutation = useContext(CoverageMutation);
  async function save(input: Record<string, unknown>) {
    const body = JSON.stringify(input);
    if (retry.current.body !== body) retry.current = { body, key: crypto.randomUUID() };
    setPending(true);
    setMessage("");
    try {
      const r = await mutation!.execute({ ...input, operationKey: retry.current.key });
      if (!r.ok) {
        setMessage(r.error);
        return null;
      }
      setMessage("Coverage saved.");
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
function Editor({
  w,
  title,
  version = 0,
  existing = false,
  build,
  children,
}: {
  w: W;
  title: string;
  version?: number;
  existing?: boolean;
  build: (d: FormData) => Record<string, unknown>;
  children: ReactNode;
}) {
  const [v, setV] = useState(version),
    [source, setSource] = useState(w.sourceFingerprint),
    [dirty, setDirty] = useState(false),
    m = useSave();
  useUnsavedPatientChanges(dirty);
  useEffect(() => {
    if (!dirty) {
      setSource(w.sourceFingerprint);
      setV(version);
    }
  }, [w.sourceFingerprint, version, dirty]);
  return (
    <form
      className="billing-stack"
      onChange={() => setDirty(true)}
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget,
          d = new FormData(form),
          input = build(d),
          r = await m.save({
            ...input,
            version: v,
            reason: String(d.get("reason")),
            ...(input.kind === "TEAM" || input.kind === "BREAK"
              ? { date: w.date, sourceFingerprint: source, reviewed: d.has("reviewed") }
              : {}),
          });
        if (r) {
          setDirty(false);
          if (existing) setV(r.version);
          else form.reset();
        }
      }}
    >
      {m.message && (
        <p className="notice" role="status">
          {m.message}
        </p>
      )}
      {dirty && source !== w.sourceFingerprint && (
        <p role="alert">
          Coverage changed while editing. Your draft is kept; reload and review before saving.
        </p>
      )}
      <fieldset className="staff-fields" disabled={m.pending || (existing && version !== v)}>
        {children}
        <label>
          Change reason
          <textarea
            name="reason"
            aria-label={`${title} reason`}
            required
            minLength={3}
            maxLength={500}
          />
        </label>
        <button className="button primary">{m.pending ? "Saving…" : title}</button>
      </fieldset>
    </form>
  );
}
function shiftLabel(w: W, id: string) {
  const c = w.shiftReferences.find((c) => c.id === id);
  return c
    ? `${w.profiles.find((p) => p.id === c.staffId)?.name} · ${w.functions.find((f) => f.id === c.functionId)?.name} · ${w.locations.find((l) => l.id === c.locationId)?.name} · ${stamp(c.start, w.timezone)} – ${stamp(c.end, w.timezone)}`
    : "Historical or cancelled shift";
}
function breakLabel(w: W, b: W["breaks"][number], relief = false) {
  const shiftId = relief ? b.reliefId : b.coverageId,
    staffId = relief ? b.reliefStaffId : b.sourceStaffId;
  if (!shiftId) return "Uncovered";
  const c = w.shiftReferences.find((c) => c.id === shiftId),
    name = w.profiles.find((p) => p.id === staffId)?.name || "Historical staff";
  if (!staffId) return "Original person not recorded · " + shiftLabel(w, shiftId);
  return c?.staffId === staffId
    ? shiftLabel(w, shiftId)
    : name + " · Source shift now: " + shiftLabel(w, shiftId);
}
function BreakEditor({ w, b }: { w: W; b?: W["breaks"][number] }) {
  return (
    <Editor
      w={w}
      title="Save break coverage"
      existing={!!b}
      version={b?.version}
      build={(d) => ({
        kind: "BREAK",
        ...(b ? { id: b.id } : {}),
        coverageId: b?.coverageId || String(d.get("coverageId")),
        reliefId: String(d.get("reliefId") || "") || null,
        start: String(d.get("start")),
        end: String(d.get("end")),
        cancelled: d.has("cancelled"),
        uncoveredAcknowledged: d.has("uncovered"),
      })}
    >
      <label>
        Person taking break
        <select
          name="coverageId"
          aria-label="Person taking break"
          defaultValue={b?.coverageId || ""}
          disabled={!!b}
          required
        >
          <option value="">Choose source shift</option>
          {w.shiftOptions.map((c) => (
            <option key={c.id} value={c.id}>
              {shiftLabel(w, c.id)}
            </option>
          ))}
        </select>
      </label>
      <label>
        Relief shift
        <select name="reliefId" aria-label="Relief shift" defaultValue={b?.reliefId || ""}>
          <option value="">No relief assigned</option>
          {w.shiftOptions.map((c) => (
            <option key={c.id} value={c.id}>
              {shiftLabel(w, c.id)}
            </option>
          ))}
        </select>
      </label>
      <small>
        Choose a different person's existing shift covering this duty, location and the full break.
        Relief is counted once in capacity. Add a shift on the daily board first if needed.
      </small>
      <div className="staff-time-fields">
        <label>
          Break starts
          <input
            type="datetime-local"
            name="start"
            defaultValue={b ? local(b.startsAt, w.timezone) : w.date + "T12:00"}
            required
          />
        </label>
        <label>
          Break ends
          <input
            type="datetime-local"
            name="end"
            defaultValue={b ? local(b.endsAt, w.timezone) : w.date + "T12:30"}
            required
          />
        </label>
      </div>
      {b && (
        <label className="billing-check">
          <input name="cancelled" type="checkbox" defaultChecked={b.cancelled} />
          Cancel break
        </label>
      )}
      <label className="billing-check">
        <input name="uncovered" type="checkbox" />I acknowledge this break has no assigned relief
      </label>
      <label className="billing-check">
        <input name="reviewed" type="checkbox" required />I reviewed the source shift and break
        coverage
      </label>
    </Editor>
  );
}
function TargetEditor({ w, t }: { w: W; t?: W["targets"][number] }) {
  return (
    <Editor
      w={w}
      title="Save coverage target"
      existing={!!t}
      version={t?.version}
      build={(d) => ({
        kind: "TARGET",
        ...(t ? { id: t.id } : {}),
        functionId: String(d.get("functionId")),
        locationId: String(d.get("locationId")),
        weekday: Number(d.get("weekday")),
        startTime: String(d.get("startTime")),
        endTime: String(d.get("endTime")),
        minimum: Number(d.get("minimum")),
        active: d.has("active"),
      })}
    >
      <label>
        Target duty
        <select
          name="functionId"
          aria-label="Target duty"
          defaultValue={t?.functionId || ""}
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
        Target location
        <select
          name="locationId"
          aria-label="Target location"
          defaultValue={t?.locationId || w.location}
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
      <label>
        Weekday
        <select
          name="weekday"
          aria-label="Weekday"
          defaultValue={t?.weekday ?? (new Date(w.date + "T12:00Z").getUTCDay() + 6) % 7}
        >
          {["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].map(
            (name, i) => (
              <option key={name} value={i}>
                {name}
              </option>
            ),
          )}
        </select>
      </label>
      <div className="staff-time-fields">
        <label>
          Target opens
          <input type="time" name="startTime" defaultValue={t?.startTime || "09:00"} required />
        </label>
        <label>
          Target closes
          <input type="time" name="endTime" defaultValue={t?.endTime || "17:00"} required />
        </label>
      </div>
      <label>
        Minimum people
        <input
          type="number"
          name="minimum"
          min={1}
          max={20}
          defaultValue={t?.minimum || 1}
          required
        />
      </label>
      <label className="billing-check">
        <input name="active" type="checkbox" defaultChecked={t?.active ?? true} />
        Active target
      </label>
    </Editor>
  );
}
function Handoff({ w }: { w: W }) {
  const [selected, setSelected] = useState<Record<string, number>>({}),
    [dirty, setDirty] = useState(false),
    m = useSave();
  useUnsavedPatientChanges(dirty);
  return (
    <section className="card padded" id="open-work">
      <h2>Reassign open work · {w.taskCount}</h2>
      <p>
        Only selected open or in-progress tasks are reassigned. Status, due date, clinical
        documentation and appointment progress remain separate. Unassigned work stays in the work
        queues.
      </p>
      {m.message && (
        <p className="notice" role="status">
          {m.message}
        </p>
      )}
      <form
        className="billing-stack"
        onChange={() => setDirty(true)}
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget,
            d = new FormData(form),
            r = await m.save({
              kind: "HANDOFF",
              from: w.from,
              to: String(d.get("to") || ""),
              visibility: w.visibility,
              tasks: Object.entries(selected).map(([id, version]) => ({ id, version })),
              reviewed: d.has("reviewed"),
              reason: String(d.get("reason")),
            });
          if (r) {
            setSelected({});
            setDirty(false);
            form.reset();
          }
        }}
      >
        <fieldset className="staff-fields" disabled={m.pending}>
          {w.tasks.map((t) => (
            <label className="billing-check" key={t.id}>
              <input
                type="checkbox"
                checked={!!selected[t.id]}
                onChange={(e) => {
                  setSelected((s) => {
                    const next = { ...s };
                    if (e.target.checked) next[t.id] = t.version;
                    else delete next[t.id];
                    return next;
                  });
                }}
              />
              <span>
                <strong>{t.title}</strong> · {t.patient.firstName} {t.patient.lastName} ·{" "}
                {t.patient.mrn}
                <small>
                  {" "}
                  · {t.status.replaceAll("_", " ")} · Due {t.dueOn} ·{" "}
                  {t.assigneeName || "Unassigned"}
                </small>
              </span>
            </label>
          ))}
          {!w.tasks.length && <p>No open work matches this source and task type.</p>}
          <label>
            Reassign to
            <select name="to" aria-label="Reassign to">
              <option value="">Unassigned</option>
              {w.profiles
                .filter((p) => p.recipient)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Handoff reason
            <textarea
              name="reason"
              aria-label="Handoff reason"
              required
              minLength={3}
              maxLength={500}
            />
          </label>
          <label className="billing-check">
            <input name="reviewed" type="checkbox" required />I reviewed the selected work and
            recipient
          </label>
          <button className="button primary" disabled={!Object.keys(selected).length}>
            Reassign selected work
          </button>
        </fieldset>
      </form>
    </section>
  );
}
export function CoverageWorkspace({ w }: { w: W }) {
  const router = useRouter(),
    [busy, setBusy] = useState(false),
    [refreshing, startRefresh] = useTransition();
  async function execute(input: Record<string, unknown>) {
    setBusy(true);
    try {
      const r = await capacityAction(input);
      if (r.ok) startRefresh(() => router.refresh());
      return r;
    } finally {
      setBusy(false);
    }
  }

  const href = (patch: Record<string, string>) =>
    "/staff/coverage?" +
    new URLSearchParams({
      date: w.date,
      location: w.location,
      from: w.from,
      visibility: w.visibility,
      ...(w.historyId ? { history: w.historyId } : {}),
      ...patch,
    });
  const pages = (label: string, p: number, count: number, key: string) => (
    <nav className="billing-actions" aria-label={label}>
      <span>
        Page {p} · {count} records
      </span>
      {p > 1 && <Link href={href({ [key]: String(p - 1) })}>Previous</Link>}
      {p * 20 < count && <Link href={href({ [key]: String(p + 1) })}>Next</Link>}
    </nav>
  );
  return (
    <CoverageMutation.Provider value={{ execute }}>
      <fieldset className="coverage-surface" disabled={busy || refreshing}>
        <div className="billing-stack">
          <form className="card padded work-filters" data-workspace-navigation="true">
            <label>
              Coverage date
              <input type="date" name="date" defaultValue={w.date} required />
            </label>
            <label>
              Coverage location
              <select name="location" aria-label="Coverage location" defaultValue={w.location}>
                <option value="">All locations</option>
                {w.locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Work assigned to
              <select name="from" aria-label="Work assigned to" defaultValue={w.from}>
                <option value="">Unassigned</option>
                {w.profiles
                  .filter((p) => p.linked)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {!p.active ? " · inactive employment" : ""}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Task type
              <select name="visibility" aria-label="Task type" defaultValue={w.visibility}>
                <option value="OPERATIONS">Operational</option>
                {w.clinical && <option value="CLINICAL">Clinical</option>}
              </select>
            </label>
            <button className="button secondary">Show coverage & work</button>
          </form>
          <section className="card padded">
            <h2>Coverage warnings · {w.warningCount}</h2>
            <p>
              Times use {w.timezone}. Targets count eligible people in current manual and published
              coverage. Breaks, approved leave and unavailability reduce capacity. Warnings never
              change patient appointments or work ownership.
            </p>
            {!w.warningCount && (
              <p>
                No gaps in configured target windows for this date and location. Without an active
                target, staffing sufficiency is unknown.
              </p>
            )}
            {w.warnings.map((a, i) => (
              <article className="work-row" key={a.targetId + i}>
                <div>
                  <strong>
                    {w.functions.find((f) => f.id === a.functionId)?.name} ·{" "}
                    {w.locations.find((l) => l.id === a.locationId)?.name}
                  </strong>
                  <p>
                    {stamp(a.start, w.timezone)} – {stamp(a.end, w.timezone)} ·{" "}
                    {a.actual === null
                      ? a.message
                      : `${a.actual} available / ${a.minimum} required`}
                  </p>
                </div>
              </article>
            ))}
            {pages("Coverage warning pages", w.warningPage, w.warningCount, "warningPage")}
          </section>
          <section className="card padded">
            <h2>Duty & provider teams</h2>
            <p>
              A provider team describes the shift's support assignment; it never grants clinical
              access or changes the provider calendar.
            </p>
            {w.coverage.map((c) => (
              <article className="work-row" key={c.id}>
                <div>
                  <strong>{w.profiles.find((p) => p.id === c.staffId)?.name}</strong>
                  <p>
                    {w.functions.find((f) => f.id === c.functionId)?.name} ·{" "}
                    {w.locations.find((l) => l.id === c.locationId)?.name} ·{" "}
                    {stamp(c.start, w.timezone)} – {stamp(c.end, w.timezone)}
                  </p>
                  <p>
                    Team: {c.providerName}
                    {c.cancelled ? " · Cancelled shift" : c.needsReview ? " · Needs review" : ""}
                  </p>
                  {c.team && (
                    <small>
                      Updated by {c.team.actorName} · {stamp(c.team.updatedAt, w.timezone)}
                    </small>
                  )}
                  {w.manager && (
                    <details>
                      <summary>Set provider team</summary>
                      <Editor
                        w={w}
                        title="Save provider team"
                        existing={!!c.team}
                        version={c.team?.version}
                        build={(d) => ({
                          kind: "TEAM",
                          ...(c.team ? { id: c.team.id } : {}),
                          coverageId: c.id,
                          providerId: String(d.get("providerId") || "") || null,
                        })}
                      >
                        <label>
                          Supporting provider
                          <select
                            name="providerId"
                            aria-label="Supporting provider"
                            defaultValue={c.team?.providerId || ""}
                          >
                            <option value="">Clinic-wide</option>
                            {w.providers.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="billing-check">
                          <input type="checkbox" name="reviewed" required />I reviewed this shift
                          and provider assignment
                        </label>
                      </Editor>
                      {c.team && (
                        <p>
                          <Link href={href({ history: c.team.id, historyPage: "1" })}>
                            Provider team history
                          </Link>
                        </p>
                      )}
                    </details>
                  )}
                </div>
              </article>
            ))}
            {!w.coverage.length && <p>No recorded shifts on this date.</p>}
            {pages("Provider team pages", w.coveragePage, w.coverageCount, "coveragePage")}
          </section>
          <section className="card padded">
            <h2>Break coverage</h2>
            <p>
              Break relief uses an existing shift covering the same duty and location. One person
              cannot cover overlapping breaks or be on break while providing relief. Keep change
              reasons operational.
            </p>
            {w.breaks.map((b) => (
              <article className="work-row" key={b.id}>
                <div className="coverage-editor">
                  <strong>{breakLabel(w, b)}</strong>
                  <p>
                    {stamp(b.startsAt, w.timezone)} – {stamp(b.endsAt, w.timezone)}
                    {b.cancelled ? " · Cancelled" : ""}
                  </p>
                  <p>Relief: {breakLabel(w, b, true)}</p>
                  {b.issues.length > 0 && <p className="notice">{b.issues.join(" · ")}</p>}
                  <small>
                    Updated by {b.actorName} · {stamp(b.updatedAt, w.timezone)}
                  </small>
                  {w.manager && (
                    <details>
                      <summary>Edit break</summary>
                      <BreakEditor w={w} b={b} />
                      <p>
                        <Link href={href({ history: b.id, historyPage: "1" })}>
                          Break change history
                        </Link>
                      </p>
                    </details>
                  )}
                </div>
              </article>
            ))}
            {!w.breaks.length && <p>No breaks recorded for this date.</p>}
            {pages("Break pages", w.breakPage, w.breakCount, "breakPage")}
            {w.manager && (
              <details>
                <summary>Add break coverage</summary>
                <BreakEditor w={w} />
              </details>
            )}
          </section>
          <Handoff w={w} key={w.from + w.visibility} />
          {pages("Handoff task pages", w.taskPage, w.taskCount, "taskPage")}
          <section className="card padded">
            <h2>Coverage targets</h2>
            <p>
              Choose a minimum number of people for each weekday, duty, location and time window.
              Targets are clinic-configured operational guidance. Split overnight targets into two
              windows.
            </p>
            {w.targets.map((t) => (
              <details key={t.id}>
                <summary>
                  {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][t.weekday]} ·{" "}
                  {w.functions.find((f) => f.id === t.functionId)?.name} ·{" "}
                  {w.locations.find((l) => l.id === t.locationId)?.name} · {t.startTime}–{t.endTime}{" "}
                  · minimum {t.minimum}
                  {!t.active ? " · inactive" : ""}
                </summary>
                {w.manager ? (
                  <>
                    <TargetEditor w={w} t={t} />
                    <p>
                      <Link href={href({ history: t.id, historyPage: "1" })}>
                        Target change history
                      </Link>
                    </p>
                  </>
                ) : (
                  <p>
                    Updated by {t.actorName} · {stamp(t.updatedAt, w.timezone)}
                  </p>
                )}
              </details>
            ))}
            {!w.targets.length && <p>No coverage targets configured.</p>}
            {pages("Coverage target pages", w.targetPage, w.targetCount, "targetPage")}
            {w.manager && (
              <details>
                <summary>Add coverage target</summary>
                <TargetEditor w={w} />
              </details>
            )}
          </section>
          {w.historyId && (
            <section className="card padded">
              <h2>Coverage change history</h2>
              {w.history.map((e) => (
                <article className="work-row" key={e.id}>
                  <div>
                    <strong>
                      {e.actorName} · {stamp(e.createdAt, w.timezone)}
                    </strong>
                    <p>{e.reason}</p>
                    <details>
                      <summary>Recorded changes</summary>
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
              {pages("Coverage history pages", w.historyPage, w.historyCount, "historyPage")}
            </section>
          )}
        </div>
      </fieldset>
    </CoverageMutation.Provider>
  );
}
