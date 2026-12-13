import { z } from "zod";
const common = { operationKey: z.uuid(), timezone: z.string().min(1).max(100) };
export const clockInput = z.union([
  z.strictObject({
    ...common,
    kind: z.literal("CLOCK_IN"),
    sessionId: z.literal(""),
    version: z.literal(0),
    profileId: z.string().min(1).max(200),
    profileVersion: z.number().int().positive(),
    locationId: z.string().min(1).max(200),
  }),
  z.strictObject({
    ...common,
    kind: z.enum(["BREAK_START", "BREAK_END", "CLOCK_OUT"]),
    sessionId: z.string().min(1).max(200),
    version: z.number().int().positive(),
  }),
]);
export type Punch = {
  id: string;
  sequence: number;
  kind: string;
  occurredAt: string;
  actorName: string;
};
export function clockDurations(
  punches: Punch[],
  now: string,
  clipStart?: string,
  clipEnd?: string,
) {
  let workMs = 0,
    breakMs = 0,
    state = "OUT",
    last: number | null = null;
  const ordered = [...punches].sort((a, b) => a.sequence - b.sequence),
    start = clipStart ? Date.parse(clipStart) : -Infinity,
    end = Math.min(Date.parse(now), clipEnd ? Date.parse(clipEnd) : Infinity);
  if (!Number.isFinite(end) || start > end) throw new Error("Time interval is unavailable.");
  for (let i = 0; i < ordered.length; i++) {
    const p = ordered[i],
      t = Date.parse(p.occurredAt);
    if (
      p.sequence !== i + 1 ||
      !Number.isFinite(t) ||
      t > Date.parse(now) ||
      (last !== null && t < last)
    )
      throw new Error("Punch sequence or timestamp needs review.");
    if (last !== null) {
      const elapsed = Math.max(0, Math.min(t, end) - Math.max(last, start));
      if (state === "WORKING") workMs += elapsed;
      else if (state === "BREAK") breakMs += elapsed;
    }
    if (p.kind === "CLOCK_IN" && state === "OUT" && i === 0) state = "WORKING";
    else if (p.kind === "BREAK_START" && state === "WORKING") state = "BREAK";
    else if (p.kind === "BREAK_END" && state === "BREAK") state = "WORKING";
    else if (p.kind === "CLOCK_OUT" && ["WORKING", "BREAK"].includes(state)) state = "CLOSED";
    else throw new Error("Clock action sequence needs review.");
    last = t;
  }
  if (last !== null) {
    const elapsed = Math.max(0, end - Math.max(last, start));
    if (state === "WORKING") workMs += elapsed;
    else if (state === "BREAK") breakMs += elapsed;
  }
  if (!Number.isSafeInteger(workMs) || !Number.isSafeInteger(breakMs))
    throw new Error("Time total exceeds safe precision.");
  return { workMs, breakMs, elapsedMs: workMs + breakMs, state };
}
