import { localInstant } from "./scheduling/calendar";

/** Explicit clinic-time presentation for proven instants; never parse an unknown wall time here. */
export function eventStamp(value: Date | string, timezone: string) {
  const instant = new Date(value);
  if (!Number.isFinite(+instant)) throw new Error("Event instant is invalid.");
  return (
    new Intl.DateTimeFormat("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      second: "2-digit",
      timeZone: timezone,
      timeZoneName: "short",
    }).format(instant) + ` · ${timezone}`
  );
}
export function interpretStoredEventTime(value: string, zone: string) {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}):(\d{2})\.(\d{3})$/.exec(value);
  if (!match || Number(match[3]) > 59) throw new Error("Original stored timestamp is invalid.");
  // localInstant rejects gaps and repeated local minutes rather than guessing DST offsets.
  return new Date(
    +localInstant(`${match[1]}T${match[2]}`, zone) + Number(match[3]) * 1000 + Number(match[4]),
  );
}
