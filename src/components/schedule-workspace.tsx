"use client";
import { appointmentChangeAction } from "@/app/visit-actions";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatInTimeZone } from "date-fns-tz";
import {
  localInstant,
  calendarViews,
  period,
  movePeriod,
  shiftMonth,
  shiftDay,
  daySchema,
  visitPresets,
  type CalendarView,
  type CalendarData,
  type SchedulingPatient,
  type CalendarAppointment,
} from "@/lib/scheduling/calendar";
import { appointmentMessage } from "@/lib/scheduling/notifications";
import { encounterAction } from "@/app/actions";
import { ActionForm } from "./forms";
import { bookScheduleAction, scheduleAppointmentStatusAction } from "@/app/schedule-actions";
import { SchedulingPatientPicker } from "./scheduling-patient-picker";
import { ScheduleSettings } from "./schedule-settings";
import { Field } from "./forms";
import { Badge } from "./ui";
const labelDay = (
  day: string,
  options: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" },
) =>
  new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(
    new Date(day + "T12:00Z"),
  );
const clock = (local: string) => {
  const [h, m] = local.slice(11).split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};
export function ScheduleWorkspace({
  providers,
  locations,
  timezone,
  today,
  practiceName,
  initialPatient,
  initialReschedule: providedReschedule,
  canEditHours,
  canReadChart,
  canBook,
}: {
  providers: { id: string; name: string }[];
  locations: { id: string; name: string }[];
  timezone: string;
  today: string;
  practiceName: string;
  initialPatient: SchedulingPatient | null;
  initialReschedule: {
    id: string;
    version: number;
    providerId: string;
    locationId: string;
    duration: number;
    reason: string;
    patientId: string;
  } | null;
  canEditHours: boolean;
  canReadChart: boolean;
  canBook: boolean;
}) {
  const [initialReschedule] = useState(providedReschedule);
  const router = useRouter(),
    params = useSearchParams();
  const day = daySchema.safeParse(params.get("date")).success ? params.get("date")! : today;
  const view = calendarViews.includes(params.get("view") as CalendarView)
    ? (params.get("view") as CalendarView)
    : "week";
  const providerId = providers.some((p) => p.id === params.get("provider"))
    ? params.get("provider")!
    : (providers.some((p) => p.id === initialReschedule?.providerId)
        ? initialReschedule!.providerId
        : providers[0]?.id) || "";
  const locationId = locations.some((l) => l.id === params.get("location"))
    ? params.get("location")!
    : (locations.some((l) => l.id === initialReschedule?.locationId)
        ? initialReschedule!.locationId
        : locations[0]?.id) || "";
  const [patient, setPatient] = useState<SchedulingPatient | null>(initialPatient),
    [duration, setDuration] = useState(initialReschedule?.duration || 30),
    [reason, setReason] = useState(initialReschedule?.reason || "Comprehensive exam"),
    [reschedulingReason, setReschedulingReason] = useState(""),
    [rescheduleReviewed, setRescheduleReviewed] = useState(false),
    [localStartsAt, setLocalStartsAt] = useState(""),
    [confirmed, setConfirmed] = useState(false),
    [channels, setChannels] = useState<("SMS" | "EMAIL")[]>([]),
    [consent, setConsent] = useState(false),
    [data, setData] = useState<CalendarData | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [bookingError, setBookingError] = useState(""),
    [success, setSuccess] = useState(""),
    [saving, setSaving] = useState(false),
    [refresh, setRefresh] = useState(0),
    [finding, setFinding] = useState(false),
    [findMessage, setFindMessage] = useState(""),
    [pendingStatus, setPendingStatus] = useState("");
  const rescheduleRequest = useRef({ fingerprint: "", key: "" });
  const booking = useRef<HTMLElement>(null),
    availabilitySequence = useRef(0);
  const refreshCalendar = useCallback(() => setRefresh((v) => v + 1), []);
  function navigate(updates: Record<string, string>) {
    const next = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(updates)) next.set(key, value);
    router.replace(`/schedule?${next}`, { scroll: false });
  }
  const query = useCallback(
    (date = day, calendarView: CalendarView = view) =>
      new URLSearchParams({
        date,
        view: calendarView,
        providerId,
        locationId,
        duration: String(duration),
        ...(initialReschedule ? { rescheduleId: initialReschedule.id } : {}),
        ...(patient ? { patientId: patient.id } : {}),
      }).toString(),
    [day, view, providerId, locationId, duration, patient, initialReschedule],
  );
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setError("");
    void fetch(`/api/schedule?${query()}`, { signal: abort.signal, cache: "no-store" })
      .then(async (r) => {
        const result = await r.json();
        if (!r.ok) throw new Error(result.error || "Schedule unavailable.");
        return result as CalendarData;
      })
      .then(setData)
      .catch((e) => {
        if (!abort.signal.aborted) setError(e.message || "Schedule unavailable.");
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [query, refresh]);
  useEffect(() => {
    setLocalStartsAt("");
    setConfirmed(false);
    setConsent(false);
    setSuccess("");
    availabilitySequence.current++;
    setFinding(false);
  }, [providerId, locationId, duration, patient?.id]);
  useEffect(() => {
    setLocalStartsAt((value) => (value.startsWith(day + "T") ? value : ""));
    availabilitySequence.current++;
    setFinding(false);
  }, [day]);
  useEffect(
    () => () => {
      availabilitySequence.current++;
    },
    [],
  );
  useEffect(() => {
    if (!patient || !localStartsAt || success) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const navigateAway = (event: MouseEvent) => {
      const anchor = (event.target as HTMLElement).closest("a[href]");
      if (
        anchor &&
        !window.confirm(
          "Leave this unfinished appointment? Your booking details are still in this page.",
        )
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const changeWorkspace = (event: SubmitEvent) => {
      if (
        (event.target as HTMLElement).matches("form[data-workspace-navigation]") &&
        !window.confirm(
          "Leave this unfinished appointment? Your booking details are still in this page.",
        )
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", navigateAway, true);
    document.addEventListener("submit", changeWorkspace, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", navigateAway, true);
      document.removeEventListener("submit", changeWorkspace, true);
    };
  }, [patient, localStartsAt, success]);
  function selectSlot(local: string) {
    setLocalStartsAt(local);
    setSuccess("");
    setBookingError("");
    setConfirmed(false);
    if (local.slice(0, 10) !== day) navigate({ date: local.slice(0, 10) });
    booking.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  async function nextAvailable() {
    const request = ++availabilitySequence.current;
    setFinding(true);
    setFindMessage("");
    try {
      const start = day < today ? today : day;
      for (let month = 0; month < 4; month++) {
        const date = month === 0 ? start : shiftMonth(start.slice(0, 7) + "-01", month);
        const response = await fetch(`/api/schedule?${query(date, "month")}`, {
          cache: "no-store",
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Availability search failed.");
        if (request !== availabilitySequence.current) return;
        const found = (result as CalendarData).days.find((d) => d.date >= start && d.slots.length);
        if (found) {
          navigate({ date: found.date, view: "day" });
          setLocalStartsAt(found.slots[0]);
          setFindMessage(
            `Next available: ${labelDay(found.date)} at ${clock(found.slots[0])}. Review before booking.`,
          );
          return;
        }
      }
      setFindMessage(
        "No fitting start times found through the next three calendar months. Try another provider, shorter visit, or later date.",
      );
    } catch (e) {
      if (request === availabilitySequence.current) setFindMessage((e as Error).message);
    } finally {
      if (request === availabilitySequence.current) setFinding(false);
    }
  }
  async function changeStatus(a: CalendarAppointment, status: string) {
    if (status === "CANCELLED" && !window.confirm(`Cancel ${a.patientName}’s appointment?`)) return;
    setPendingStatus(a.id);
    setError("");
    try {
      const result = await scheduleAppointmentStatusAction(a.id, status, a.version);
      if (!result.ok) setError(result.error || "Update failed.");
      else refreshCalendar();
    } catch {
      setError("Connection interrupted. Refresh to verify the appointment status.");
    } finally {
      setPendingStatus("");
    }
  }
  function appointmentCard(a: CalendarAppointment, compact = false) {
    return (
      <article
        className={`schedule-appointment ${a.status === "CANCELLED" ? "is-cancelled" : a.status === "NO_SHOW" ? "is-no-show" : ""}`}
        key={a.id}
      >
        <div className="schedule-appointment-top">
          <strong>{formatInTimeZone(new Date(a.startsAt), timezone, "h:mm a")}</strong>
          <span>{a.confirmedAt ? "Confirmed" : "Unconfirmed"}</span>
        </div>
        <Link href={`/patients/${a.patientId}`}>{a.patientName}</Link>
        <p>{a.reason}</p>
        <Link href={`/appointments/${a.id}`}>Appointment details & history</Link>
        {!["CANCELLED", "NO_SHOW"].includes(a.status) && (
          <Link
            className={`insurance-readiness-badge ${a.insurance.ready ? "ready" : "needs-attention"}`}
            href={`/patients/${a.patientId}/insurance?appointment=${a.id}`}
          >
            {a.insurance.label}
          </Link>
        )}
        {!compact && (
          <>
            <Badge status={a.status} />
            <div className="button-group">
              {canBook && a.status === "SCHEDULED" && !a.confirmedAt && (
                <button
                  type="button"
                  className="button secondary small"
                  disabled={pendingStatus === a.id}
                  onClick={() => void changeStatus(a, "CONFIRMED")}
                >
                  Mark confirmed
                </button>
              )}
              {canBook && a.status === "SCHEDULED" && (
                <button
                  type="button"
                  className="button secondary small"
                  disabled={pendingStatus === a.id}
                  onClick={() => void changeStatus(a, "CHECKED_IN")}
                >
                  Check in
                </button>
              )}
              {a.status === "CHECKED_IN" && !a.encounterId && canReadChart && (
                <ActionForm action={encounterAction} label="Start exam" variant="primary small">
                  <input type="hidden" name="patientId" value={a.patientId} />
                  <input type="hidden" name="appointmentId" value={a.id} />
                  <input type="hidden" name="template" value="COMPREHENSIVE" />
                </ActionForm>
              )}
              {a.encounterId && canReadChart && (
                <Link className="button secondary small" href={`/encounters/${a.encounterId}`}>
                  Open chart
                </Link>
              )}
              {canBook && ["SCHEDULED", "CHECKED_IN"].includes(a.status) && (
                <button
                  type="button"
                  className="button ghost small"
                  disabled={pendingStatus === a.id}
                  onClick={() => void changeStatus(a, "CANCELLED")}
                >
                  Cancel
                </button>
              )}
            </div>
            {!!a.notices.length && (
              <small>
                {a.notices
                  .map(
                    (n) =>
                      `${n.channel}: ${n.status === "SUPPRESSED" ? "suppressed" : "not sent — provider not connected"}`,
                  )
                  .join(" · ")}
              </small>
            )}
          </>
        )}
      </article>
    );
  }
  let notificationPreview = "Choose a valid date and time to preview the appointment message.";
  try {
    if (localStartsAt)
      notificationPreview = appointmentMessage(
        practiceName,
        localInstant(localStartsAt, timezone),
        timezone,
      );
  } catch {
    /* Preserve the partially entered local time for correction. */
  }
  const range = period(day, view),
    selectedDay = data?.days.find((d) => d.date === day);
  const title =
    view === "day"
      ? labelDay(day, { weekday: "long", month: "long", day: "numeric", year: "numeric" })
      : view === "week"
        ? `${labelDay(range.start)} – ${labelDay(movePeriod(range.end, "day", -1), { month: "short", day: "numeric", year: "numeric" })}`
        : view === "quarter"
          ? `Q${Math.floor(new Date(day + "T12:00Z").getUTCMonth() / 3) + 1} · ${day.slice(0, 4)}`
          : view === "year"
            ? day.slice(0, 4)
            : labelDay(day, { month: "long", year: "numeric" });
  const dailyBlocks = (date: string) =>
    (data?.blocks || []).filter(
      (b) =>
        new Date(b.startsAt) < localInstant(shiftDay(date, 1) + "T00:00", timezone) &&
        new Date(b.endsAt) > localInstant(date + "T00:00", timezone),
    );
  const blockCard = (block: CalendarData["blocks"][number]) => (
    <div className="schedule-time-block" key={block.id}>
      <strong>{block.label}</strong>
      <span>
        {formatInTimeZone(new Date(block.startsAt), timezone, "MMM d, h:mm a")} –{" "}
        {formatInTimeZone(new Date(block.endsAt), timezone, "MMM d, h:mm a")}
      </span>
    </div>
  );
  const dailyAppointments = (date: string) =>
    data?.appointments.filter(
      (a) => formatInTimeZone(new Date(a.startsAt), timezone, "yyyy-MM-dd") === date,
    ) || [];
  function monthGrid(month: string, mini = false) {
    const monthDays = period(month, "month").days,
      offset = (new Date(monthDays[0] + "T12:00Z").getUTCDay() + 6) % 7;
    return (
      <div className={mini ? "schedule-mini-month" : "schedule-month"} key={month}>
        {mini && (
          <button
            type="button"
            className="schedule-month-title"
            onClick={() => navigate({ date: month, view: "month" })}
          >
            {labelDay(month, { month: "long" })}
          </button>
        )}
        <div className="schedule-month-grid">
          {["M", "T", "W", "T", "F", "S", "S"].map((w, i) => (
            <span className="weekday" key={i} aria-hidden="true">
              {w}
            </span>
          ))}
          {Array.from({ length: offset }, (_, i) => (
            <span key={`blank${i}`} />
          ))}
          {monthDays.map((date) => {
            const d = data?.days.find((d) => d.date === date),
              n = d?.slots.length || 0;
            return (
              <button
                type="button"
                key={date}
                className={`schedule-date-cell ${n ? "has-openings" : ""} ${date === day ? "selected" : ""} ${date === today ? "is-today" : ""}`}
                aria-label={`${labelDay(date, { weekday: "long", month: "long", day: "numeric" })}: ${d?.appointments || 0} appointments, ${n} available start times`}
                aria-pressed={date === day}
                disabled={loading}
                onClick={() => navigate({ date, view: mini ? "day" : view })}
              >
                <strong>{Number(date.slice(-2))}</strong>
                {!mini && (
                  <>
                    <span>{d?.appointments || 0} booked</span>
                    <small>{n ? `${n} starts` : d?.blocked ? "Closed" : "No starts"}</small>
                  </>
                )}
              </button>
            );
          })}
        </div>
      </div>
    );
  }
  if (!providers.length || !locations.length)
    return <div className="notice">Add an active optometrist and location before scheduling.</div>;
  return (
    <div className="scheduling-workspace">
      <div className="schedule-toolbar">
        <div>
          <h1>Schedule</h1>
          <p>
            {timezone} · {providers.find((p) => p.id === providerId)?.name}
          </p>
        </div>
        <div className="button-group">
          <Link className="button secondary small" href="/recalls">
            Recalls &amp; waitlist
          </Link>
          {canBook && (
            <Link className="button secondary small" href="/insurance">
              Insurance preparation
            </Link>
          )}
          {canBook && data && (
            <ScheduleSettings
              data={data}
              providerId={providerId}
              locationId={locationId}
              day={day}
              canEditHours={canEditHours}
              onChanged={refreshCalendar}
            />
          )}
          <button
            type="button"
            className="button primary"
            disabled={!canBook}
            onClick={() => {
              booking.current?.scrollIntoView({ behavior: "smooth", block: "start" });
              booking.current
                ?.querySelector<HTMLInputElement>('input[type="search"]')
                ?.focus({ preventScroll: true });
            }}
          >
            New appointment
          </button>
        </div>
      </div>
      <div className="schedule-filters">
        <Field label="Provider">
          <select value={providerId} onChange={(e) => navigate({ provider: e.target.value })}>
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Location">
          <select value={locationId} onChange={(e) => navigate({ location: e.target.value })}>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Schedule date">
          <input
            type="date"
            value={day}
            onChange={(e) => {
              if (daySchema.safeParse(e.target.value).success) navigate({ date: e.target.value });
            }}
          />
        </Field>
        <div className="schedule-view-switch" role="group" aria-label="Calendar view">
          {calendarViews.map((v) => (
            <button
              type="button"
              className={v === view ? "active" : ""}
              key={v}
              aria-pressed={v === view}
              onClick={() => navigate({ view: v })}
            >
              {v.charAt(0).toUpperCase() + v.slice(1)}
            </button>
          ))}
        </div>
      </div>
      <div className={`scheduling-layout ${!canBook ? "read-only" : ""}`}>
        <section className="schedule-calendar-column" aria-label="Appointment calendar">
          <section
            className="card schedule-calendar"
            aria-label={`${view} calendar`}
            aria-busy={loading}
          >
            <div className="schedule-period-heading">
              <div className="button-group">
                <button
                  type="button"
                  className="button secondary small"
                  aria-label="Previous period"
                  onClick={() => navigate({ date: movePeriod(day, view, -1) })}
                >
                  ‹
                </button>
                <button
                  type="button"
                  className="button secondary small"
                  onClick={() => navigate({ date: today })}
                >
                  Today
                </button>
                <button
                  type="button"
                  className="button secondary small"
                  aria-label="Next period"
                  onClick={() => navigate({ date: movePeriod(day, view, 1) })}
                >
                  ›
                </button>
              </div>
              <h2>{title}</h2>
              <button
                type="button"
                className="button secondary small"
                disabled={loading}
                onClick={refreshCalendar}
              >
                Refresh
              </button>
            </div>
            <div className="schedule-legend">
              <span>
                <i />
                Available starts
              </span>
              <span>
                Counts fit the selected {duration}-minute visit{patient ? " and patient" : ""}.
              </span>
              {data?.demo && <strong>Demo hours · Mon–Fri 9–5</strong>}
            </div>
            {error && (
              <div className="notice error" role="alert">
                {error}{" "}
                <button type="button" className="button secondary small" onClick={refreshCalendar}>
                  Retry
                </button>
              </div>
            )}
            {loading && (
              <p className="schedule-loading" role="status">
                Updating calendar and availability…
              </p>
            )}
            {data && !error && (
              <div className={loading ? "schedule-loading-content" : ""}>
                {view === "day" && (
                  <div className="schedule-day-list">
                    {dailyBlocks(day).map(blockCard)}
                    {dailyAppointments(day).length ? (
                      dailyAppointments(day).map((a) => appointmentCard(a))
                    ) : (
                      <p className="muted-text">
                        No appointments on this date. Choose an available start to book.
                      </p>
                    )}
                  </div>
                )}
                {view === "week" && (
                  <div className="schedule-week-scroll">
                    <div className="schedule-week">
                      {data.days.map((d) => (
                        <section
                          className={`schedule-week-day ${d.date === day ? "selected" : ""}`}
                          key={d.date}
                        >
                          <button
                            type="button"
                            className="schedule-week-heading"
                            onClick={() => navigate({ date: d.date, view: "day" })}
                          >
                            <strong>{labelDay(d.date, { weekday: "short" })}</strong>
                            <span>{labelDay(d.date, { month: "short", day: "numeric" })}</span>
                          </button>
                          <small>
                            {d.appointments} booked · {d.slots.length} starts
                          </small>
                          <div className="schedule-week-slots">
                            <span className="schedule-availability-label">Open starts</span>
                            {d.slots.slice(0, 2).map((slot) => (
                              <button
                                type="button"
                                className="schedule-slot compact"
                                key={slot}
                                disabled={loading || !canBook}
                                onClick={() => selectSlot(slot)}
                              >
                                {clock(slot)}
                              </button>
                            ))}
                            {d.slots.length > 2 && (
                              <button
                                type="button"
                                className="button ghost small"
                                onClick={() => navigate({ date: d.date, view: "day" })}
                              >
                                +{d.slots.length - 2} starts
                              </button>
                            )}
                            {!d.slots.length && (
                              <span className="muted-text">
                                {d.blocked ? "Closed" : "No starts"}
                              </span>
                            )}
                          </div>
                          {dailyAppointments(d.date)
                            .filter((a) => a.status !== "CANCELLED")
                            .map((a) => appointmentCard(a, true))}
                        </section>
                      ))}
                    </div>
                  </div>
                )}
                {view === "month" && (
                  <div className="schedule-month-scroll">{monthGrid(range.start)}</div>
                )}
                {(view === "quarter" || view === "year") && (
                  <div className={`schedule-months ${view}`}>
                    {Array.from({ length: view === "quarter" ? 3 : 12 }, (_, i) =>
                      monthGrid(shiftMonth(range.start, i), true),
                    )}
                  </div>
                )}
              </div>
            )}
          </section>
          <section
            className="card padded schedule-availability"
            aria-label="Available appointments"
          >
            <div className="history-section-heading">
              <div>
                <h2>Available starts · {labelDay(day)}</h2>
                <p className="muted-text">
                  {duration} minutes · {providers.find((p) => p.id === providerId)?.name} ·{" "}
                  {locations.find((l) => l.id === locationId)?.name}
                </p>
              </div>
              <button
                type="button"
                className="button secondary"
                disabled={finding || loading}
                onClick={() => void nextAvailable()}
              >
                {finding ? "Finding…" : "Find next available"}
              </button>
            </div>
            {findMessage && (
              <p className="notice" role="status">
                {findMessage}
              </p>
            )}
            {!loading && selectedDay && !selectedDay.slots.length && (
              <p className="muted-text">
                {selectedDay.blocked
                  ? "No working hours on this date."
                  : "No fitting start times remain on this date."}{" "}
                Try the next available date or another provider.
              </p>
            )}
            <div className="schedule-slot-grid">
              {selectedDay?.slots.map((slot) => (
                <button
                  type="button"
                  className={`schedule-slot ${localStartsAt === slot ? "selected" : ""}`}
                  aria-pressed={localStartsAt === slot}
                  disabled={loading || !canBook}
                  key={slot}
                  onClick={() => selectSlot(slot)}
                >
                  {clock(slot)}
                </button>
              ))}
            </div>
            <p className="muted-text">
              Start times are choices, not reserved holds. Availability is checked again when you
              book.
            </p>
          </section>
          {!["day", "week"].includes(view) &&
            (!!dailyAppointments(day).length || !!dailyBlocks(day).length) && (
              <section className="card padded">
                <h2>{labelDay(day)} · Appointment details</h2>
                <div className="schedule-day-list">
                  {dailyBlocks(day).map(blockCard)}
                  {dailyAppointments(day).map((a) => appointmentCard(a))}
                </div>
              </section>
            )}
        </section>
        {canBook && (
          <aside
            className="card padded schedule-booking"
            id="new"
            ref={booking}
            aria-label="Book an appointment"
          >
            <h2>{initialReschedule ? "Reschedule appointment" : "Book an appointment"}</h2>
            <p className="muted-text">Find the caller, choose a start, and review.</p>
            <fieldset className="form-fields" disabled={saving || Boolean(initialReschedule)}>
              <SchedulingPatientPicker
                patient={patient}
                onSelect={(p) => {
                  setPatient(p);
                  setChannels([]);
                  setConsent(false);
                }}
              />
            </fieldset>
            <form
              className="stack"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!patient) {
                  setBookingError("Choose or create a patient first.");
                  return;
                }
                setSaving(true);
                setBookingError("");
                setSuccess("");
                try {
                  const payload = {
                    patientId: patient.id,
                    providerId,
                    locationId,
                    localStartsAt,
                    duration,
                    reason,
                    notificationChannels: channels,
                    notificationConsent: consent,
                    confirmed,
                  };
                  const fingerprint = JSON.stringify({
                    ...payload,
                    reschedulingReason,
                    rescheduleReviewed,
                  });
                  if (rescheduleRequest.current.fingerprint !== fingerprint)
                    rescheduleRequest.current = { fingerprint, key: crypto.randomUUID() };
                  const result = initialReschedule
                    ? await appointmentChangeAction({
                        operation: "RESCHEDULE",
                        appointmentId: initialReschedule.id,
                        version: initialReschedule.version,
                        operationKey: rescheduleRequest.current.key,
                        providerId,
                        locationId,
                        localStartsAt,
                        duration,
                        visitReason: reason,
                        reason: reschedulingReason,
                        reviewed: rescheduleReviewed,
                      })
                    : await bookScheduleAction(payload);
                  if (!result.ok) {
                    setBookingError(result.error || "Booking failed.");
                    refreshCalendar();
                    return;
                  }
                  if (initialReschedule) {
                    setSuccess("Appointment rescheduled.");
                    setLocalStartsAt("");
                    router.push(`/appointments/${initialReschedule.id}?saved=yes`);
                    return;
                  }
                  setSuccess(
                    `Appointment scheduled for ${patient.firstName} ${patient.lastName} on ${labelDay(localStartsAt.slice(0, 10))} at ${clock(localStartsAt)}. ${channels.length ? "Notification drafts recorded; nothing has been sent." : ""}`,
                  );
                  navigate({ date: localStartsAt.slice(0, 10), view: "day" });
                  refreshCalendar();
                  setLocalStartsAt("");
                  setConsent(false);
                  setChannels([]);
                  setConfirmed(false);
                } catch {
                  setBookingError(
                    "Connection interrupted. Refresh the calendar to check whether the booking succeeded before trying again.",
                  );
                } finally {
                  setSaving(false);
                }
              }}
            >
              <fieldset disabled={saving} className="form-fields stack">
                <Field label="Visit type">
                  <select
                    defaultValue="0"
                    onChange={(e) => {
                      const preset = visitPresets[Number(e.target.value)];
                      if (preset) {
                        setDuration(preset.duration);
                        setReason(preset.label);
                      }
                    }}
                  >
                    {visitPresets.map((p, i) => (
                      <option value={i} key={p.label}>
                        {p.label} · {p.duration} min
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Duration">
                  <select value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
                    {[15, 30, 45, 60, 90, 120].map((n) => (
                      <option key={n} value={n}>
                        {n} minutes
                      </option>
                    ))}
                  </select>
                </Field>
                <Field
                  label={`Date & time (${timezone})`}
                  hint="Choose an available start or enter a time within working hours."
                >
                  <input
                    type="datetime-local"
                    required
                    value={localStartsAt}
                    onChange={(e) => {
                      setLocalStartsAt(e.target.value);
                      setSuccess("");
                      setConfirmed(false);
                    }}
                  />
                </Field>
                <Field label="Visit reason">
                  <input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    required
                    maxLength={300}
                  />
                </Field>
                {initialReschedule && (
                  <>
                    <Field label="Rescheduling reason">
                      <textarea
                        value={reschedulingReason}
                        onChange={(e) => setReschedulingReason(e.target.value)}
                        required
                        minLength={3}
                        maxLength={1000}
                      />
                    </Field>
                    <label className="check">
                      <input
                        type="checkbox"
                        required
                        checked={rescheduleReviewed}
                        onChange={(e) => setRescheduleReviewed(e.target.checked)}
                      />
                      I reviewed the patient, provider, location and new appointment time
                    </label>
                    <p className="notice">
                      The original booking remains in revision history. Confirmation is cleared and
                      old notification previews are suppressed; no new message is sent.
                    </p>
                  </>
                )}
                {!initialReschedule && (
                  <>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={confirmed}
                        onChange={(e) => setConfirmed(e.target.checked)}
                      />
                      Patient confirmed this appointment by phone
                    </label>
                    <details className="schedule-notification-options">
                      <summary>Email / text confirmation</summary>
                      <p className="muted-text">
                        Preview only — messaging providers are not connected. No messages will be
                        sent.
                      </p>
                      {(["SMS", "EMAIL"] as const).map((channel) => (
                        <label className="check" key={channel}>
                          <input
                            type="checkbox"
                            checked={channels.includes(channel)}
                            disabled={!patient}
                            onChange={(e) => {
                              setChannels((old) =>
                                e.target.checked
                                  ? [...old, channel]
                                  : old.filter((c) => c !== channel),
                              );
                              setConsent(false);
                            }}
                          />
                          {channel === "SMS"
                            ? `Text (${patient?.phone || "no phone recorded"})`
                            : `Email (${patient?.email || "no email recorded"})`}
                        </label>
                      ))}
                      {!!channels.length && (
                        <>
                          <p className="notice">{notificationPreview}</p>
                          <label className="check">
                            <input
                              type="checkbox"
                              checked={consent}
                              required
                              onChange={(e) => setConsent(e.target.checked)}
                            />
                            The caller verified these contact details and gave permission for this
                            appointment notification.
                          </label>
                        </>
                      )}
                    </details>
                  </>
                )}
                {patient && localStartsAt && (
                  <div className="schedule-booking-summary">
                    <strong>
                      {patient.firstName} {patient.lastName}
                    </strong>
                    <p>
                      {labelDay(localStartsAt.slice(0, 10))} · {clock(localStartsAt)} · {duration}{" "}
                      minutes
                    </p>
                    <p>
                      {providers.find((p) => p.id === providerId)?.name} ·{" "}
                      {locations.find((l) => l.id === locationId)?.name}
                    </p>
                  </div>
                )}
                {bookingError && (
                  <p className="notice error" role="alert">
                    {bookingError}
                  </p>
                )}
                {success && (
                  <p className="notice success" role="status">
                    {success}
                  </p>
                )}
                <button className="button primary" disabled={saving || !patient || !localStartsAt}>
                  {saving
                    ? "Saving…"
                    : initialReschedule
                      ? "Reschedule appointment"
                      : "Schedule appointment"}
                </button>
              </fieldset>
            </form>
          </aside>
        )}
      </div>
    </div>
  );
}
