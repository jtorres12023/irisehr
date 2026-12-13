import { createHash } from "node:crypto";
import { formatInTimeZone } from "date-fns-tz";
import type { Context } from "../auth";
import type { Tx } from "../db";
import { capacityDay } from "../staffing/capacity-service";
import { localInstant, shiftDay, windowsSchema } from "../scheduling/calendar";
import type { MetricDefinition } from "./definitions";
import type { ReportResult, ReportSnapshot, ReportSourceRow } from "./service";

type Window = ReportSnapshot["window"];
type Scope = ReportSnapshot["scope"];
type Options = {
  locations: { id: string; name: string }[];
  providers: { id: string; name: string }[];
};
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const limit = 5000;
function bounded<T>(rows: T[]): T[] {
  if (rows.length > limit)
    throw new Error(
      "Operational report exceeds 5,000 source records. Narrow the dates or filters; no partial snapshot was saved.",
    );
  return rows;
}
function safe(value: number) {
  if (!Number.isSafeInteger(value))
    throw new Error("Operational total exceeds safe integer precision.");
  return value;
}
type Span = [number, number];
export function union(spans: Span[]): Span[] {
  const result: Span[] = [];
  for (const [a, b] of spans.filter(([a, b]) => a < b).sort((a, b) => a[0] - b[0])) {
    const last = result.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else result.push([a, b]);
  }
  return result;
}
function intersect(a: Span[], b: Span[]) {
  const result: Span[] = [];
  let i = 0,
    j = 0;
  while (i < a.length && j < b.length) {
    const start = Math.max(a[i][0], b[j][0]),
      end = Math.min(a[i][1], b[j][1]);
    if (start < end) result.push([start, end]);
    if (a[i][1] < b[j][1]) i++;
    else j++;
  }
  return result;
}
export function subtract(spans: Span[], removed: Span[]): Span[] {
  const result: Span[] = [];
  for (const [start, end] of union(spans)) {
    let cursor = start;
    for (const [a, b] of union(removed)) {
      if (b <= cursor) continue;
      if (a >= end) break;
      if (a > cursor) result.push([cursor, a]);
      cursor = Math.max(cursor, b);
      if (cursor >= end) break;
    }
    if (cursor < end) result.push([cursor, end]);
  }
  return result;
}
const minutes = (spans: Span[]) => spans.reduce((n, [a, b]) => n + (b - a) / 60000, 0);
function age(date: Date, cutoffDay: string, timezone: string) {
  const day = formatInTimeZone(date, timezone, "yyyy-MM-dd");
  return Math.max(
    0,
    Math.round((+new Date(cutoffDay + "T12:00Z") - +new Date(day + "T12:00Z")) / 86400000),
  );
}
function aging(rows: ReportSourceRow[]) {
  return [
    { label: "0–7 days", value: rows.filter((r) => r.ageDays! <= 7).length, unit: "records" },
    {
      label: "8–30 days",
      value: rows.filter((r) => r.ageDays! > 7 && r.ageDays! <= 30).length,
      unit: "records",
    },
    { label: "31+ days", value: rows.filter((r) => r.ageDays! > 30).length, unit: "records" },
  ];
}
/** All adapters run inside the caller's repeatable-read transaction. Only requested families load. */
export function operationsCollector(
  tx: Tx,
  ctx: Context,
  window: Window,
  scope: Scope,
  opts: Options,
  generatedAt: string,
) {
  const where = { practiceId: ctx.practiceId },
    loc = scope.locationId ? { locationId: scope.locationId } : {},
    provider = scope.providerId ? { providerId: scope.providerId } : {},
    start = new Date(window.start),
    end = new Date(window.endExclusive),
    currentDay = formatInTimeZone(new Date(generatedAt), ctx.timezone, "yyyy-MM-dd");
  const base = (
    id: string,
    href: string,
    label: string,
    basisDate: string,
    status: string,
    locationId = "",
    providerId = "",
    version: number | null = null,
  ): ReportSourceRow => ({
    id,
    href,
    label,
    basisDate,
    status,
    locationId,
    providerId,
    version,
    contribution: 1,
    locationName:
      opts.locations.find((l) => l.id === locationId)?.name || "Not linked to a location",
    providerName: opts.providers.find((p) => p.id === providerId)?.name || "Not applicable",
  });
  function result(
    d: MetricDefinition,
    rows: ReportSourceRow[],
    extra: Partial<ReportResult> = {},
    evidence: unknown = rows,
  ): ReportResult {
    bounded(rows);
    const value = rows.reduce((n, r) => n + r.contribution, 0);
    if (!Number.isFinite(value)) throw new Error("Invalid operational report value.");
    return { definition: d, value, rows, fingerprint: hash(evidence), ...extra };
  }
  let schedule: ReturnType<typeof scheduleSource> | undefined;
  async function scheduleSource() {
    const appointments = bounded(
      await tx.appointment.findMany({
        where: { ...where, ...loc, ...provider, startsAt: { lt: end }, endsAt: { gt: start } },
        select: {
          id: true,
          startsAt: true,
          endsAt: true,
          providerId: true,
          locationId: true,
          status: true,
          version: true,
        },
        orderBy: { id: "asc" },
        take: limit + 1,
      }),
    );
    const hours = bounded(
      await tx.scheduleHours.findMany({
        where: { ...where, ...loc, ...provider },
        orderBy: { id: "asc" },
        take: limit + 1,
      }),
    );
    const blocks = bounded(
      await tx.scheduleBlock.findMany({
        where: {
          ...where,
          ...provider,
          active: true,
          startsAt: { lt: end },
          endsAt: { gt: start },
        },
        orderBy: { id: "asc" },
        take: limit + 1,
      }),
    );
    bounded([...appointments, ...hours, ...blocks]);
    const pairs = new Map<string, { providerId: string; locationId: string }>();
    for (const a of [...hours, ...appointments]) pairs.set(a.providerId + ":" + a.locationId, a);
    if (scope.locationId && scope.providerId)
      pairs.set(scope.providerId + ":" + scope.locationId, {
        providerId: scope.providerId,
        locationId: scope.locationId,
      });
    let unavailable = !pairs.size
      ? "No explicit provider/location hours are configured for this scope."
      : "";
    const available = new Map<string, Span[]>(),
      rows: ReportSourceRow[] = [];
    for (const pair of pairs.values()) {
      const h = hours.find(
        (h) => h.providerId === pair.providerId && h.locationId === pair.locationId,
      );
      if (!h) {
        unavailable =
          "Some provider/location pairs have no explicit hours. Configure hours before measuring utilization.";
        continue;
      }
      const parsed = windowsSchema.safeParse(h.windows);
      if (!parsed.success) {
        unavailable = "Working hours require configuration review.";
        continue;
      }
      const spans: Span[] = [];
      for (let day = window.from; day <= window.through; day = shiftDay(day, 1)) {
        for (const w of parsed.data.filter(
          (w) => w.day === new Date(day + "T12:00Z").getUTCDay(),
        )) {
          try {
            spans.push([
              +localInstant(day + "T" + w.start, ctx.timezone),
              +localInstant(day + "T" + w.end, ctx.timezone),
            ]);
          } catch {
            unavailable =
              "Working-hour boundaries are ambiguous or nonexistent in the clinic timezone. Review configuration.";
          }
        }
      }
      available.set(pair.providerId, [...(available.get(pair.providerId) || []), ...spans]);
      rows.push({
        ...base(
          h.id,
          "/schedule",
          "Working-hour configuration",
          generatedAt,
          "CURRENT_CONFIGURATION",
          h.locationId,
          h.providerId,
          h.version,
        ),
        contribution: 0,
        provenance: JSON.stringify(parsed.data),
      });
    }
    let bookable = 0,
      reserved = 0,
      outside = 0;
    for (const [providerId, spans] of available) {
      const open = subtract(
        spans,
        blocks.filter((b) => b.providerId === providerId).map((b) => [+b.startsAt, +b.endsAt]),
      );
      const busy = union(
        appointments
          .filter(
            (a) =>
              a.providerId === providerId && a.status !== "CANCELLED" && a.status !== "NO_SHOW",
          )
          .map((a) => [Math.max(+start, +a.startsAt), Math.min(+end, +a.endsAt)]),
      );
      const booked = intersect(open, busy);
      bookable += minutes(open);
      reserved += minutes(booked);
      outside += minutes(busy) - minutes(booked);
      for (let i = 0; i < open.length; i++)
        rows.push({
          ...base(
            `${providerId}:capacity:${i}`,
            "/schedule",
            "Bookable provider interval",
            new Date(open[i][0]).toISOString(),
            "BOOKABLE",
            scope.locationId,
            providerId,
          ),
          contribution: 0,
          intervalEnd: new Date(open[i][1]).toISOString(),
          denominator: minutes([open[i]]),
          numerator: minutes(intersect([open[i]], busy)),
        });
    }
    for (const b of blocks)
      rows.push({
        ...base(
          b.id,
          "/schedule",
          "Provider time-off block",
          b.startsAt.toISOString(),
          "BLOCKED",
          "",
          b.providerId,
        ),
        contribution: 0,
        intervalEnd: b.endsAt.toISOString(),
      });
    for (const a of appointments)
      rows.push({
        ...base(
          a.id,
          `/appointments/${a.id}`,
          "Appointment",
          a.startsAt.toISOString(),
          a.status,
          a.locationId,
          a.providerId,
          a.version,
        ),
        contribution: 0,
        intervalEnd: a.endsAt.toISOString(),
      });
    bounded(rows);
    return {
      rows,
      bookable,
      reserved,
      outside,
      unavailable,
      fingerprint: hash({ hours, blocks, appointments, scope, window }),
    };
  }
  let stocks: ReturnType<typeof stockSource> | undefined;
  async function stockSource() {
    const records = bounded(
      await tx.inventoryStock.findMany({
        where: { ...where, ...loc, createdAt: { lt: end } },
        orderBy: { id: "asc" },
        take: limit + 1,
      }),
    );
    const movements = bounded(
      await tx.inventoryMovement.findMany({
        where: { ...where, ...loc, createdAt: { lt: end } },
        orderBy: { id: "asc" },
        take: limit + 1,
      }),
    );
    const items = bounded(
      await tx.inventoryItem.findMany({
        where: { ...where, id: { in: records.map((s) => s.itemId) } },
        select: { id: true, sku: true, stockUnit: true },
        orderBy: { id: "asc" },
        take: limit + 1,
      }),
    );
    bounded([...records, ...movements, ...items]);
    return records.map((s) => {
      const ledger = movements.filter((m) => m.stockId === s.id),
        item = items.find((i) => i.id === s.itemId),
        known = ledger.some((m) => m.kind === "OPENING");
      const opening = safe(
          ledger.filter((m) => m.createdAt < start).reduce((n, m) => n + m.quantity, 0),
        ),
        change = safe(
          ledger.filter((m) => m.createdAt >= start).reduce((n, m) => n + m.quantity, 0),
        );
      return {
        ...base(
          s.id,
          `/inventory/${s.itemId}`,
          item?.sku || "Stock position",
          window.through,
          known ? "KNOWN" : "UNKNOWN_OPENING",
          s.locationId,
        ),
        quantity: known ? safe(opening + change) : null,
        stockUnit: item?.stockUnit || "",
        openingQuantity:
          known && ledger.some((m) => m.kind === "OPENING" && m.createdAt < start) ? opening : null,
        changeQuantity: change,
        provenance: `Recorded ledger ${hash(ledger.map((m) => [m.id, m.quantity, m.kind, m.createdAt, m.stockUnit]))}; ${ledger.length} entries. Opening acquisition cost unknown.`,
      };
    });
  }
  async function purchasing(d: MetricDefinition) {
    const orders = bounded(
      await tx.inventoryOrder.findMany({
        where: { ...where, ...loc, ...(d.id.endsWith("open_lines") ? { state: "OPEN" } : {}) },
        select: { id: true, locationId: true, reference: true, state: true, version: true },
        orderBy: { id: "asc" },
        take: limit + 1,
      }),
    );
    const lines = bounded(
      await tx.inventoryOrderLine.findMany({
        where: { ...where, orderId: { in: orders.map((o) => o.id) } },
        orderBy: { id: "asc" },
        take: limit + 1,
      }),
    );
    const receipts = bounded(
      await tx.inventoryReceiptLine.findMany({
        where: {
          ...where,
          orderLineId: { in: lines.map((l) => l.id) },
          ...(d.id.endsWith("receipt_cost") ? { createdAt: { gte: start, lt: end } } : {}),
        },
        orderBy: { id: "asc" },
        take: limit + 1,
      }),
    );
    bounded([...orders, ...lines, ...receipts]);
    const rows: ReportSourceRow[] = [];
    const unit = (v: unknown) =>
      typeof v === "object" && v !== null && "stockUnit" in v
        ? String(v.stockUnit)
        : "See issued line";
    if (d.id.endsWith("receipt_cost")) {
      for (const r of receipts) {
        const line = lines.find((l) => l.id === r.orderLineId)!,
          order = orders.find((o) => o.id === line.orderId)!;
        rows.push({
          ...base(
            r.id,
            `/inventory/purchasing?order=${order.id}`,
            `Receipt line · ${order.reference}`,
            r.createdAt.toISOString(),
            "GROSS_RECEIPT",
            order.locationId,
          ),
          contribution: safe(r.quantity * r.unitCostMinor),
          quantity: r.quantity,
          stockUnit: unit(line.itemSnapshot),
          amountMinor: safe(r.quantity * r.unitCostMinor),
          provenance: `Receipt ${r.receiptId}; issued line ${line.id}; unit cost ${r.unitCostMinor} USD_MINOR; gross receipt, not valuation.`,
        });
      }
    } else {
      for (const line of lines) {
        const quantity =
          line.quantity -
          receipts.filter((r) => r.orderLineId === line.id).reduce((n, r) => n + r.quantity, 0);
        if (quantity <= 0) continue;
        const order = orders.find((o) => o.id === line.orderId)!;
        rows.push({
          ...base(
            line.id,
            `/inventory/purchasing?order=${order.id}`,
            `Outstanding line · ${order.reference}`,
            generatedAt,
            "CURRENT_OPEN",
            order.locationId,
            "",
            order.version,
          ),
          quantity,
          stockUnit: unit(line.itemSnapshot),
          provenance: `Ordered ${line.quantity}; gross received ${line.quantity - quantity}; current state, independent of selected dates.`,
        });
      }
    }
    const r = result(d, rows, {}, { orders, lines, receipts });
    safe(r.value!);
    return r;
  }
  return async (d: MetricDefinition): Promise<ReportResult> => {
    if (d.maxDays && window.days > d.maxDays)
      throw new Error(`${d.label} is limited to ${d.maxDays} clinic days. Narrow the date range.`);
    if (d.id === "schedule.no_shows") {
      const records = bounded(
        await tx.appointment.findMany({
          where: {
            ...where,
            ...loc,
            ...provider,
            status: "NO_SHOW",
            startsAt: { gte: start, lt: end },
          },
          select: { id: true, startsAt: true, locationId: true, providerId: true, version: true },
          orderBy: { id: "asc" },
          take: limit + 1,
        }),
      );
      return result(
        d,
        records.map((a) =>
          base(
            a.id,
            `/appointments/${a.id}`,
            "No-show appointment",
            a.startsAt.toISOString(),
            "NO_SHOW",
            a.locationId,
            a.providerId,
            a.version,
          ),
        ),
      );
    }
    if (d.id.startsWith("schedule.")) {
      const s = await (schedule ??= scheduleSource()),
        ratio = d.id === "schedule.utilization",
        bookable = d.id === "schedule.bookable_minutes";
      const rows = s.rows.map((r) => ({
        ...r,
        contribution: r.status === "BOOKABLE" ? (bookable ? r.denominator! : r.numerator!) : 0,
      }));
      const unavailableReason =
        s.unavailable ||
        (ratio && !s.bookable
          ? "No configured bookable minutes in this interval; utilization has no denominator."
          : "");
      return result(
        d,
        rows,
        {
          value: unavailableReason
            ? null
            : ratio
              ? Math.round((s.reserved / s.bookable) * 10000)
              : bookable
                ? s.bookable
                : s.reserved,
          ...(ratio ? { ratio: { numerator: s.reserved, denominator: s.bookable } } : {}),
          ...(unavailableReason ? { unavailableReason } : {}),
          breakdown: [
            {
              label:
                "Appointment minutes outside configured availability (per provider, deduplicated)",
              value: s.outside,
              unit: "minutes",
            },
          ],
        },
        s.fingerprint,
      );
    }
    if (d.id.startsWith("inventory.")) {
      const all = await (stocks ??= stockSource());
      return result(
        d,
        all.filter((r) => (r.status === "KNOWN") === d.id.endsWith("known_positions")),
        {},
        all,
      );
    }
    if (d.id.startsWith("purchasing.")) return purchasing(d);
    if (d.id === "workforce.scheduled_minutes") {
      const assignments = bounded(
        await tx.coverageAssignment.findMany({
          where: {
            ...where,
            ...loc,
            cancelled: false,
            startsAt: { lt: end },
            endsAt: { gt: start },
          },
          orderBy: [{ staffId: "asc" }, { startsAt: "asc" }, { id: "asc" }],
          take: limit + 1,
        }),
      );
      const people = bounded(
        await tx.staffProfile.findMany({
          where: { ...where, id: { in: assignments.map((a) => a.staffId) } },
          select: { id: true, displayName: true },
          orderBy: { id: "asc" },
          take: limit + 1,
        }),
      );
      const duties = bounded(
        await tx.staffFunction.findMany({
          where: { ...where, id: { in: assignments.map((a) => a.functionId) } },
          select: { id: true, name: true },
          orderBy: { id: "asc" },
          take: limit + 1,
        }),
      );
      bounded([...assignments, ...people, ...duties]);
      const staffEnd = new Map<string, number>();
      const rows = assignments.map((a) => {
        if ((staffEnd.get(a.staffId) || -Infinity) > +a.startsAt)
          throw new Error(
            "Overlapping staff assignments require correction before reporting planned duty time.",
          );
        staffEnd.set(a.staffId, +a.endsAt);
        return {
          ...base(
            a.id,
            `/staff?date=${formatInTimeZone(new Date(Math.max(+start, +a.startsAt)), ctx.timezone, "yyyy-MM-dd")}&location=${encodeURIComponent(a.locationId)}`,
            `${people.find((p) => p.id === a.staffId)?.displayName || "Historical staff"} · ${duties.find((d) => d.id === a.functionId)?.name || "Historical duty"}`,
            a.startsAt.toISOString(),
            "PLANNED",
            a.locationId,
            "",
            a.version,
          ),
          intervalEnd: a.endsAt.toISOString(),
          contribution: (Math.min(+end, +a.endsAt) - Math.max(+start, +a.startsAt)) / 60000,
          provenance: `Staff ${a.staffId}; duty ${a.functionId}; ${a.rosterId ? "published roster" : "direct assignment"}. Planned, not worked.`,
        };
      });
      return result(d, rows);
    }
    if (d.id === "workforce.gap_minutes") {
      const rows: ReportSourceRow[] = [],
        evidence: string[] = [];
      let targetCount = 0,
        unknown = false;
      for (let day = window.from; day <= window.through; day = shiftDay(day, 1)) {
        const c = await capacityDay(tx, ctx, day, scope.locationId, limit);
        evidence.push(c.sourceFingerprint);
        targetCount += c.targetCount;
        for (const [i, w] of c.warnings.entries()) {
          unknown ||= w.actual === null;
          rows.push({
            ...base(
              `${day}:${w.targetId}:${i}`,
              `/staff/coverage?date=${day}&location=${encodeURIComponent(w.locationId)}`,
              "Coverage target deficit",
              w.start,
              w.actual === null ? "REVIEW_REQUIRED" : "BELOW_TARGET",
              w.locationId,
            ),
            contribution:
              w.actual === null
                ? 0
                : ((w.minimum - w.actual) * (+new Date(w.end) - +new Date(w.start))) / 60000,
            intervalEnd: w.end,
            provenance: `Duty ${w.functionId}; minimum ${w.minimum}; available ${w.actual ?? "unknown"}; ${w.message}`,
          });
          bounded(rows);
        }
      }
      const unavailableReason = !targetCount
        ? "No active coverage targets apply to the selected dates and location."
        : unknown
          ? "Some targets require configuration review; the complete deficit cannot be calculated."
          : "";
      return result(
        d,
        rows,
        {
          ...(unavailableReason ? { value: null, unavailableReason } : {}),
          breakdown: [{ label: "Applicable daily targets", value: targetCount, unit: "targets" }],
        },
        evidence,
      );
    }
    if (d.id.startsWith("tasks.")) {
      const visibility = d.id === "tasks.clinical.aging" ? "CLINICAL" : "OPERATIONS";
      const tasks = bounded(
        await tx.workTask.findMany({
          where: { ...where, visibility, status: { in: ["OPEN", "IN_PROGRESS"] } },
          select: {
            id: true,
            createdAt: true,
            dueOn: true,
            status: true,
            assigneeId: true,
            version: true,
          },
          orderBy: { id: "asc" },
          take: limit + 1,
        }),
      );
      const rows = tasks.map((t) => ({
        ...base(
          t.id,
          `/work/${t.id}`,
          visibility === "CLINICAL" ? "Clinical task" : "Operational task",
          generatedAt,
          t.status,
          "",
          "",
          t.version,
        ),
        ageDays: age(t.createdAt, currentDay, ctx.timezone),
        dueOn: t.dueOn,
        provenance: `${t.assigneeId ? "Assigned" : "Unassigned"}; created ${t.createdAt.toISOString()}; ${t.dueOn < currentDay ? "overdue" : "not overdue"} at generation.`,
      }));
      return result(d, rows, {
        breakdown: [
          ...aging(rows),
          {
            label: "Overdue at generation",
            value: tasks.filter((t) => t.dueOn < currentDay).length,
            unit: "tasks",
          },
          { label: "Unassigned", value: tasks.filter((t) => !t.assigneeId).length, unit: "tasks" },
        ],
      });
    }
    if (d.id === "encounters.unsigned_aging") {
      const encounters = bounded(
        await tx.encounter.findMany({
          where: {
            ...where,
            ...provider,
            createdAt: { lt: end },
            OR: [{ signedAt: null }, { signedAt: { gte: end } }],
            ...(scope.locationId
              ? {
                  appointment: { is: { practiceId: ctx.practiceId, locationId: scope.locationId } },
                }
              : {}),
          },
          select: {
            id: true,
            createdAt: true,
            signedAt: true,
            providerId: true,
            version: true,
            appointment: { select: { locationId: true } },
          },
          orderBy: { id: "asc" },
          take: limit + 1,
        }),
      );
      const rows = encounters.map((e) => ({
        ...base(
          e.id,
          `/encounters/${e.id}`,
          "Unsigned chart at cutoff",
          e.createdAt.toISOString(),
          "UNSIGNED_AT_CUTOFF",
          e.appointment?.locationId || "",
          e.providerId,
          e.version,
        ),
        ageDays: age(e.createdAt, window.through, ctx.timezone),
        provenance: e.signedAt
          ? `Signed after cutoff: ${e.signedAt.toISOString()}. Version is the captured current record.`
          : "Unsigned at generation. Version is the captured current record.",
      }));
      return result(d, rows, { breakdown: aging(rows) });
    }
    throw new Error("Unknown operational metric.");
  };
}
