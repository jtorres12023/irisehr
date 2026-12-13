"use client";
import { useEffect, useRef, useState } from "react";
import {
  scheduleHoursAction,
  scheduleBlockAction,
  removeBlockAction,
} from "@/app/schedule-actions";
import { type HoursWindow, type CalendarData } from "@/lib/scheduling/calendar";
import { Field } from "./forms";
const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export function ScheduleSettings({
  data,
  providerId,
  locationId,
  day,
  canEditHours,
  onChanged,
}: {
  data: CalendarData;
  providerId: string;
  locationId: string;
  day: string;
  canEditHours: boolean;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false),
    [windows, setWindows] = useState<HoursWindow[]>(data.windows),
    [error, setError] = useState(""),
    [pending, setPending] = useState(false),
    [message, setMessage] = useState("");
  const dialog = useRef<HTMLDialogElement>(null),
    opener = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);
  function close() {
    dialog.current?.close();
    setOpen(false);
    opener.current?.focus({ preventScroll: true });
  }
  return (
    <>
      <button
        type="button"
        ref={opener}
        className="button secondary small"
        onClick={() => {
          setWindows(data.windows);
          setError("");
          setMessage("");
          setOpen(true);
        }}
      >
        Hours & time off
      </button>
      <dialog
        className="modal schedule-settings-dialog"
        ref={dialog}
        aria-label="Working hours and time off"
        onCancel={(e) => {
          e.preventDefault();
          if (!pending) close();
        }}
      >
        <div className="history-section-heading">
          <h2>Hours & time off</h2>
          <button
            type="button"
            className="button secondary small"
            disabled={pending}
            onClick={close}
          >
            Close
          </button>
        </div>
        <p>
          Working hours apply to this provider and location. Time-off blocks apply to the provider
          across all locations.
        </p>
        {canEditHours ? (
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              setPending(true);
              setError("");
              const result = await scheduleHoursAction({
                providerId,
                locationId,
                version: data.hoursVersion,
                windows,
              }).catch(() => ({
                ok: false,
                error: "Connection interrupted. Reload to verify hours before retrying.",
              }));
              setPending(false);
              if (!result.ok) setError(result.error || "Save failed.");
              else {
                setMessage("Working hours saved.");
                onChanged();
                close();
              }
            }}
          >
            <fieldset disabled={pending} className="form-fields stack">
              <h3>Weekly working hours</h3>
              <p className="muted-text">
                {data.demo
                  ? "Demo defaults — save to configure this provider’s hours."
                  : "Configured hours"}
                . Add another window for a split day or lunch break.
              </p>
              {dayNames.map((name, dayIndex) => (
                <div className="hours-day" key={name}>
                  <label className="check">
                    <input
                      type="checkbox"
                      aria-label={`${name} open`}
                      checked={windows.some((w) => w.day === dayIndex)}
                      onChange={(e) =>
                        setWindows((old) =>
                          e.target.checked
                            ? [...old, { day: dayIndex, start: "09:00", end: "17:00" }]
                            : old.filter((w) => w.day !== dayIndex),
                        )
                      }
                    />
                    {name}
                  </label>
                  <div>
                    {windows.map((w, i) =>
                      w.day === dayIndex ? (
                        <div className="hours-window" key={i}>
                          <input
                            type="time"
                            aria-label={`${name} window ${i + 1} opens`}
                            value={w.start}
                            onChange={(e) =>
                              setWindows((old) =>
                                old.map((v, n) => (n === i ? { ...v, start: e.target.value } : v)),
                              )
                            }
                            required
                          />
                          <span>to</span>
                          <input
                            type="time"
                            aria-label={`${name} window ${i + 1} closes`}
                            value={w.end}
                            onChange={(e) =>
                              setWindows((old) =>
                                old.map((v, n) => (n === i ? { ...v, end: e.target.value } : v)),
                              )
                            }
                            required
                          />
                          <button
                            type="button"
                            className="button ghost small"
                            aria-label={`Remove ${name} window ${i + 1}`}
                            onClick={() => setWindows((old) => old.filter((_, n) => n !== i))}
                          >
                            Remove
                          </button>
                        </div>
                      ) : null,
                    )}
                    {windows.some((w) => w.day === dayIndex) && (
                      <button
                        type="button"
                        className="button ghost small"
                        onClick={() =>
                          setWindows((old) => [
                            ...old,
                            { day: dayIndex, start: "17:00", end: "18:00" },
                          ])
                        }
                      >
                        Add window
                      </button>
                    )}
                  </div>
                </div>
              ))}
              <button className="button primary">Save working hours</button>
            </fieldset>
          </form>
        ) : (
          <p className="notice">
            An administrator can edit recurring working hours. Staff can add time-off blocks below.
          </p>
        )}
        <hr />
        <form
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            setPending(true);
            setError("");
            try {
              const result = await scheduleBlockAction({
                providerId,
                ...Object.fromEntries(form),
              }).catch(() => ({
                ok: false,
                error: "Connection interrupted. Refresh to verify whether the block was created.",
              }));
              if (!result.ok) setError(result.error || "Block failed.");
              else {
                setMessage("Time blocked.");
                onChanged();
                close();
              }
            } finally {
              setPending(false);
            }
          }}
        >
          <h3>Block provider time</h3>
          <fieldset disabled={pending} className="form-fields stack">
            <div className="form-grid">
              <Field label="Block starts">
                <input
                  type="datetime-local"
                  name="startsAt"
                  defaultValue={`${day}T12:00`}
                  required
                />
              </Field>
              <Field label="Block ends">
                <input type="datetime-local" name="endsAt" defaultValue={`${day}T13:00`} required />
              </Field>
            </div>
            <Field
              label="Block label"
              hint="Use a general label, such as lunch, leave, or training."
            >
              <input name="label" required maxLength={100} />
            </Field>
            <button className="button secondary">Block time</button>
          </fieldset>
        </form>
        {!!data.blocks.length && (
          <section className="stack">
            <h3>Blocks in this calendar period</h3>
            {data.blocks.map((b) => (
              <div className="schedule-block-item" key={b.id}>
                <span>
                  {b.label} · {new Date(b.startsAt).toLocaleString()}
                </span>
                <button
                  type="button"
                  className="button ghost small"
                  disabled={pending}
                  onClick={async () => {
                    setPending(true);
                    const result = await removeBlockAction(b.id).catch(() => ({
                      ok: false,
                      error: "Connection interrupted. Refresh to verify the block.",
                    }));
                    setPending(false);
                    if (!result.ok) setError(result.error || "Removal failed.");
                    else {
                      onChanged();
                      close();
                    }
                  }}
                >
                  Remove block
                </button>
              </div>
            ))}
          </section>
        )}
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        {message && (
          <p className="notice success" role="status">
            {message}
          </p>
        )}
      </dialog>
    </>
  );
}
