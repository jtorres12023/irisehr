import { z } from "zod";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
export const calendarViews = ["day", "week", "month", "quarter", "year"] as const;
export type CalendarView = (typeof calendarViews)[number];
export const daySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => {
    const d = new Date(s + "T12:00:00Z");
    return (
      Number.isFinite(+d) &&
      d.toISOString().slice(0, 10) === s &&
      s >= "1900-01-01" &&
      s <= "9998-12-31"
    );
  }, "Choose a valid calendar date.");
export const windowsSchema = z
  .array(
    z
      .strictObject({
        day: z.number().int().min(0).max(6),
        start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
        end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      })
      .refine((w) => w.end > w.start, "Closing time must follow opening time."),
  )
  .max(28)
  .superRefine((windows, ctx) => {
    for (let i = 0; i < windows.length; i++)
      for (let j = i + 1; j < windows.length; j++)
        if (
          windows[i].day === windows[j].day &&
          windows[i].start < windows[j].end &&
          windows[i].end > windows[j].start
        )
          ctx.addIssue({ code: "custom", message: "Working-hour windows cannot overlap." });
  });
export type HoursWindow = z.infer<typeof windowsSchema>[number];
export const demoHours: HoursWindow[] = [1, 2, 3, 4, 5].map((day) => ({
  day,
  start: "09:00",
  end: "17:00",
}));
export const visitPresets = [
  { label: "Comprehensive exam", duration: 30 },
  { label: "Contact lens fitting", duration: 45 },
  { label: "Problem visit", duration: 15 },
  { label: "Extended exam", duration: 60 },
];
export function shiftDay(day: string, amount: number) {
  const d = new Date(day + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + amount);
  return d.toISOString().slice(0, 10);
}
export function shiftMonth(day: string, amount: number) {
  const d = new Date(day + "T12:00:00Z"),
    date = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + amount);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(date, last));
  return d.toISOString().slice(0, 10);
}
export function period(day: string, view: CalendarView) {
  daySchema.parse(day);
  const d = new Date(day + "T12:00:00Z");
  let start = day,
    end = shiftDay(day, 1);
  if (view === "week") {
    start = shiftDay(day, -((d.getUTCDay() + 6) % 7));
    end = shiftDay(start, 7);
  }
  if (view === "month") {
    start = day.slice(0, 7) + "-01";
    end = shiftMonth(start, 1);
  }
  if (view === "quarter") {
    start = `${d.getUTCFullYear()}-${String(Math.floor(d.getUTCMonth() / 3) * 3 + 1).padStart(2, "0")}-01`;
    end = shiftMonth(start, 3);
  }
  if (view === "year") {
    start = day.slice(0, 4) + "-01-01";
    end = shiftMonth(start, 12);
  }
  const days: string[] = [];
  for (let cursor = start; cursor < end; cursor = shiftDay(cursor, 1)) days.push(cursor);
  return { start, end, days };
}
export function movePeriod(day: string, view: CalendarView, direction: number) {
  return view === "day"
    ? shiftDay(day, direction)
    : view === "week"
      ? shiftDay(day, direction * 7)
      : shiftMonth(day, direction * (view === "month" ? 1 : view === "quarter" ? 3 : 12));
}
export function localInstant(local: string, timezone: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local))
    throw new Error("Choose a valid local date and time.");
  daySchema.parse(local.slice(0, 10));
  const result = fromZonedTime(local, timezone);
  if (
    !Number.isFinite(+result) ||
    formatInTimeZone(result, timezone, "yyyy-MM-dd'T'HH:mm") !== local
  )
    throw new Error("This local time does not exist. Choose another time.");
  for (const minutes of [-120, -90, -60, -30, 30, 60, 90, 120])
    if (
      formatInTimeZone(new Date(+result + minutes * 60000), timezone, "yyyy-MM-dd'T'HH:mm") ===
      local
    )
      throw new Error("This time is ambiguous during a clock change. Choose another time.");
  return result;
}
export type BusyInterval = { startsAt: Date | string; endsAt: Date | string };
export function overlaps(a: BusyInterval, b: BusyInterval) {
  return +new Date(a.startsAt) < +new Date(b.endsAt) && +new Date(a.endsAt) > +new Date(b.startsAt);
}
export function withinHours(
  startsAt: Date,
  endsAt: Date,
  timezone: string,
  windows: HoursWindow[],
) {
  const day = formatInTimeZone(startsAt, timezone, "yyyy-MM-dd"),
    weekday = new Date(day + "T12:00:00Z").getUTCDay();
  return windows.some((w) => {
    if (w.day !== weekday) return false;
    try {
      return (
        +startsAt >= +localInstant(`${day}T${w.start}`, timezone) &&
        +endsAt <= +localInstant(`${day}T${w.end}`, timezone)
      );
    } catch {
      return false;
    }
  });
}
export function availableStarts(
  day: string,
  timezone: string,
  windows: HoursWindow[],
  busy: BusyInterval[],
  duration: number,
  now = new Date(),
) {
  const weekday = new Date(day + "T12:00:00Z").getUTCDay(),
    result: string[] = [];
  for (const w of windows.filter((w) => w.day === weekday)) {
    let opening: Date, closing: Date;
    try {
      opening = localInstant(`${day}T${w.start}`, timezone);
      closing = localInstant(`${day}T${w.end}`, timezone);
    } catch {
      continue;
    }
    const transition =
      formatInTimeZone(opening, timezone, "xxx") !== formatInTimeZone(closing, timezone, "xxx");
    const [h, m] = w.start.split(":").map(Number),
      [eh, em] = w.end.split(":").map(Number);
    for (let minute = h * 60 + m; minute + duration <= eh * 60 + em; minute += 15) {
      const local = `${day}T${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
      try {
        const start = transition
            ? localInstant(local, timezone)
            : new Date(+opening + (minute - (h * 60 + m)) * 60000),
          end = new Date(+start + duration * 60000);
        if (
          start >= now &&
          end <= closing &&
          !busy.some((b) => overlaps({ startsAt: start, endsAt: end }, b))
        )
          result.push(local);
      } catch {
        /* Skip nonexistent or ambiguous DST times. */
      }
    }
  }
  return result.sort();
}
export type SchedulingPatient = {
  id: string;
  firstName: string;
  lastName: string;
  mrn: string;
  dateOfBirth: string;
  phone: string;
  email: string;
};
export type CalendarAppointment = {
  version: number;
  id: string;
  patientId: string;
  patientName: string;
  startsAt: string;
  endsAt: string;
  reason: string;
  status: string;
  confirmedAt: string | null;
  encounterId: string | null;
  notices: { channel: string; status: string }[];
  insurance: import("../insurance/contract").InsuranceReadiness;
};
export type CalendarData = {
  days: { date: string; appointments: number; slots: string[]; blocked: boolean }[];
  appointments: CalendarAppointment[];
  blocks: { id: string; startsAt: string; endsAt: string; label: string }[];
  demo: boolean;
  windows: HoursWindow[];
  hoursVersion: number;
};
