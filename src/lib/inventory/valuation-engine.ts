import { cents } from "../accounting/contract";
export const valuationMethod = "FIFO_RECORDED_V1";
export type CostMovement = {
  id: string;
  stockId: string;
  itemId: string;
  kind: string;
  quantity: number;
  recordedAt: string;
  groupId: string;
  groupRecordedAt: string;
  reversalOfId: string | null;
  unitCostMinor: number | null;
  costSourceId: string | null;
};
type Layer = {
  origin: string;
  quantity: number;
  unitCostMinor: number | null;
  costSourceId: string | null;
};
export type CostStock = {
  id: string;
  itemId: string;
  sku: string;
  name: string;
  unit: string;
  location: string;
};
type State = { layers: Layer[]; opened: boolean; sequenceValid: boolean; quantity: number };
const sum = (layers: Layer[]) => ({
  knownMinor: cents(
    layers.reduce(
      (n, l) => n + (l.unitCostMinor === null ? 0 : cents(l.quantity * l.unitCostMinor)),
      0,
    ),
  ),
  unknownQuantity: layers.reduce((n, l) => n + (l.unitCostMinor === null ? l.quantity : 0), 0),
});
export function replayValuation(stocks: CostStock[], movements: CostMovement[], start: string) {
  const states = new Map(
    stocks.map((s) => [
      s.id,
      { layers: [], opened: false, sequenceValid: true, quantity: 0 } as State,
    ]),
  );
  const issues: { code: string; movementId: string; stockId: string; message: string }[] = [],
    events: {
      movementId: string;
      stockId: string;
      kind: string;
      quantity: number;
      recordedAt: string;
      knownChangeMinor: number;
      unknownChangeQuantity: number;
      valueMinor: number | null;
      costSourceId: string | null;
      costPieces: Layer[];
    }[] = [],
    history = new Map<string, { move: CostMovement; pieces: Layer[] }[]>();
  const opening = new Map<
    string,
    { quantity: number | null; knownMinor: number; unknownQuantity: number }
  >();
  const groups = new Map<string, CostMovement[]>();
  for (const m of movements) {
    if (m.unitCostMinor !== null && (!Number.isSafeInteger(m.unitCostMinor) || m.unitCostMinor < 0))
      throw new Error("Invalid acquisition cost.");
    if (!Number.isSafeInteger(m.quantity)) throw new Error("Unsafe stock quantity.");
    const a = groups.get(m.groupId) || [];
    a.push(m);
    groups.set(m.groupId, a);
  }
  const ordered = [...groups.values()].sort(
    (a, b) =>
      a[0].groupRecordedAt.localeCompare(b[0].groupRecordedAt) ||
      a[0].groupId.localeCompare(b[0].groupId),
  );
  const captureOpening = () => {
    for (const [id, s] of states)
      opening.set(id, { quantity: s.opened ? s.quantity : null, ...sum(s.layers) });
  };
  function consume(s: State, quantity: number, origin?: string) {
    const pieces: Layer[] = [];
    let remaining = quantity;
    for (const l of s.layers) {
      if (!remaining) break;
      if (origin && l.origin !== origin) continue;
      const take = Math.min(remaining, l.quantity);
      if (take) {
        pieces.push({ ...l, quantity: take });
        l.quantity -= take;
        remaining -= take;
      }
    }
    s.layers = s.layers.filter((l) => l.quantity > 0);
    return { pieces, remaining };
  }
  let opened = false;
  for (const group of ordered) {
    const groupTime = group[0].groupRecordedAt;
    if (!opened && groupTime >= start) {
      captureOpening();
      opened = true;
    }
    const prior = new Map(
      group.map((m) => {
        const s = states.get(m.stockId);
        if (!s) throw new Error("Movement stock is unavailable.");
        return [m.stockId, { ...sum(s.layers), quantity: s.quantity }];
      }),
    );
    const original = group[0].reversalOfId ? history.get(group[0].reversalOfId) : null;
    const transfer = group.some((m) => m.kind === "TRANSFER_OUT" || m.kind === "TRANSFER_IN"),
      validTransfer =
        transfer &&
        group.length === 2 &&
        group.some((m) => m.kind === "TRANSFER_OUT" && m.quantity < 0) &&
        group.some((m) => m.kind === "TRANSFER_IN" && m.quantity > 0) &&
        group.reduce((n, m) => n + m.quantity, 0) === 0 &&
        new Set(group.map((m) => m.itemId)).size === 1 &&
        new Set(group.map((m) => m.stockId)).size === 2;
    const orderedLegs = [...group].sort(
      (a, b) => a.quantity - b.quantity || a.id.localeCompare(b.id),
    );
    let transferred: Layer[] = [];
    const records: { move: CostMovement; pieces: Layer[] }[] = [];
    for (const m of orderedLegs) {
      const s = states.get(m.stockId)!;
      let pieces: Layer[] = [];
      let issue = "";
      if (m.kind === "OPENING") {
        if (s.opened) issue = "Duplicate opening evidence.";
        s.opened = true;
      }
      if (!s.opened) issue = "No recorded opening quantity at this cutoff.";
      if (transfer && !validTransfer)
        issue = "Transfer does not have a complete equal item/location pair.";
      if (m.reversalOfId) {
        const old = original?.find((r) => r.move.stockId === m.stockId);
        if (!old || old.move.quantity !== -m.quantity)
          issue = "Original cost legs are unavailable or inconsistent.";
        else if (m.quantity > 0) {
          pieces = old.pieces.map((l) => ({ ...l }));
          s.layers.push(...pieces.map((l) => ({ ...l })));
        } else if (m.quantity < 0) {
          // Undo only the actual original incoming layers, never substitute later receipts.
          const taken = consume(s, -m.quantity, old.move.id);
          pieces = taken.pieces;
          if (taken.remaining)
            issue =
              "Original incoming cost layers were consumed or transferred; review this reversal's cost basis.";
        }
      } else if (m.quantity > 0) {
        if (transfer && validTransfer) {
          pieces = transferred.map((l) => ({ ...l, origin: m.id }));
          if (pieces.reduce((n, l) => n + l.quantity, 0) !== m.quantity)
            issue = "Transfer cost evidence is incomplete.";
        } else {
          const supported = ["OPENING", "RECEIPT", "ADJUST", "COUNT"].includes(m.kind);
          if (!supported) issue = "Unsupported positive cost source.";
          pieces = [
            {
              origin: m.id,
              quantity: m.quantity,
              unitCostMinor: supported ? m.unitCostMinor : null,
              costSourceId: m.costSourceId,
            },
          ];
        }
        s.layers.push(...pieces.map((l) => ({ ...l })));
      } else if (m.quantity < 0) {
        if (!["COUNT", "ADJUST", "DAMAGE", "RETURN", "TRANSFER_OUT"].includes(m.kind))
          issue = "Unsupported negative cost source.";
        const taken = consume(s, -m.quantity);
        pieces = taken.pieces;
        if (taken.remaining)
          issue = "Movement exceeds preceding recorded stock; cost chronology needs review.";
        if (transfer) transferred = pieces;
      }
      s.quantity += m.quantity;
      if (s.quantity < 0 || !Number.isSafeInteger(s.quantity))
        issue = "Recorded stock quantity is negative or unsafe.";
      if (issue) {
        s.sequenceValid = false;
        issues.push({
          code: "COST_SEQUENCE",
          movementId: m.id,
          stockId: m.stockId,
          message: issue,
        });
        s.layers =
          s.quantity > 0
            ? [{ origin: m.id, quantity: s.quantity, unitCostMinor: null, costSourceId: null }]
            : [];
      }
      const value = sum(pieces);
      records.push({ move: m, pieces: pieces.map((l) => ({ ...l })) });
      if (m.quantity > 0 && m.unitCostMinor === null && !transfer && !m.reversalOfId)
        issues.push({
          code: "MISSING_COST",
          movementId: m.id,
          stockId: m.stockId,
          message:
            "Acquisition cost is unknown; provide reviewed evidence for eligible opening/count/adjustment stock.",
        });
      const before = prior.get(m.stockId)!,
        after = sum(s.layers);
      events.push({
        movementId: m.id,
        stockId: m.stockId,
        kind: m.kind,
        quantity: m.quantity,
        recordedAt: groupTime,
        knownChangeMinor: cents(after.knownMinor - before.knownMinor),
        unknownChangeQuantity: after.unknownQuantity - before.unknownQuantity,
        valueMinor:
          issue || value.unknownQuantity
            ? null
            : cents(value.knownMinor * (m.quantity < 0 ? -1 : 1)),
        costSourceId: m.costSourceId,
        costPieces: pieces,
      });
    }
    history.set(group[0].groupId, records);
  }
  if (!opened) captureOpening();
  const rows = stocks.map((stock) => {
    const state = states.get(stock.id)!,
      o = opening.get(stock.id)!,
      closing = sum(state.layers),
      activity = events.filter((e) => e.stockId === stock.id && e.recordedAt >= start),
      unknown = !state.opened || !state.sequenceValid || closing.unknownQuantity > 0;
    if (!state.opened)
      issues.push({
        code: "UNKNOWN_OPENING",
        movementId: "",
        stockId: stock.id,
        message: "Opening quantity is unavailable at the recording cutoff.",
      });
    return {
      ...stock,
      openingQuantity: o.quantity,
      openingKnownMinor: o.knownMinor,
      openingUnknownQuantity: o.unknownQuantity,
      quantity: state.opened ? state.quantity : null,
      knownMinor: closing.knownMinor,
      unknownQuantity: closing.unknownQuantity,
      valueMinor: unknown ? null : closing.knownMinor,
      quantityChange: activity.reduce((n, e) => n + e.quantity, 0),
      knownChangeMinor: cents(activity.reduce((n, e) => n + e.knownChangeMinor, 0)),
      unknownChangeQuantity: activity.reduce((n, e) => n + e.unknownChangeQuantity, 0),
    };
  });
  const totalKnownMinor = cents(rows.reduce((n, r) => n + r.knownMinor, 0));
  return {
    rows,
    events: events.filter((e) => e.recordedAt >= start),
    issues,
    totalKnownMinor,
    totalValueMinor: rows.some((r) => r.valueMinor === null) ? null : totalKnownMinor,
  };
}
