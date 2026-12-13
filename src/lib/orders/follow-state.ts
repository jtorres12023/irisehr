import type {
  ClinicalOrder,
  ClinicalOrderEvent,
  ClinicalOrderResult,
  ClinicalOrderFollowEvent,
  WorkTask,
} from "@prisma/client";
import type { OrderData } from "./contract";
import type { FollowData } from "./follow-contract";
type Doc = { id: string; name: string; status: string; sha256: string; category: string };
export type ReceiptSource = {
  order: ClinicalOrder;
  events: ClinicalOrderEvent[];
  results: ClinicalOrderResult[];
  documents: Doc[];
  voided: (string | null)[];
};
export type Owner = { id: string; name: string };
export function reviewEvidence(s: ReceiptSource) {
  const active = s.results.filter((r) => !s.voided.includes(r.id));
  const ids = new Set(active.flatMap((r) => (r.documentId ? [r.documentId] : [])));
  return {
    orderId: s.order.id,
    receiptVersion: Math.max(
      1,
      ...s.events
        .filter((e) => ["RESULT_ADDED", "RESULT_VOIDED"].includes(e.kind))
        .map((e) => e.version),
    ),
    resultIds: active.map((r) => r.id).sort(),
    documents: s.documents
      .filter((d) => ids.has(d.id))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((d) => ({
        id: d.id,
        name: d.name,
        status: d.status,
        sha256: d.sha256,
        category: d.category,
      })),
  };
}
// JSONB object key order is not stable; compare canonical content rather than serialized field order.
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object")
    return JSON.stringify(
      Object.entries(v)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, n]) => [k, canonical(n)]),
    );
  return JSON.stringify(v);
}
export function followState(
  s: ReceiptSource,
  events: ClinicalOrderFollowEvent[],
  owners: Owner[],
  task: WorkTask | null,
  today: string,
) {
  const evidence = reviewEvidence(s),
    last = (k: string) => events.filter((e) => e.kind === k).at(-1),
    reopened = last("REOPEN")?.version ?? 0;
  const matches = (e: ClinicalOrderFollowEvent) =>
    canonical(e.evidence) === canonical(evidence) && e.version > reopened;
  const review = events.filter((e) => e.kind === "REVIEW" && matches(e)).at(-1) ?? null,
    exception = events.filter((e) => e.kind === "EXCEPTION" && matches(e)).at(-1) ?? null,
    lastReview = last("REVIEW") ?? null,
    decision = (review?.data ?? {}) as FollowData;
  const voidedContacts = events
      .filter((e) => e.kind === "VOID_CONTACT")
      .map((e) => (e.data as FollowData).contactId),
    contacts = events.filter((e) => e.kind === "CONTACT" && !voidedContacts.includes(e.id)),
    contact = contacts.filter((e) => (e.data as FollowData).reviewId === review?.id).at(-1) ?? null,
    assignment = events.filter((e) => ["ASSIGN", "REVIEW"].includes(e.kind)).at(-1),
    assigned = assignment?.data as FollowData | undefined,
    data = s.order.data as OrderData,
    ownerId = assigned ? (assigned.ownerId ?? "") : data.orderedBy.id,
    owner = owners.find((o) => o.id === ownerId) ?? null,
    attempted = (contact?.data ?? {}) as FollowData,
    scheduledDueOn =
      (contact && contact.version > (assignment?.version ?? 0) && attempted.outcome !== "REACHED"
        ? attempted.nextDueOn
        : assigned?.dueOn) ?? data.expectedOn;
  const dueOn =
    task && task.status !== "COMPLETED" && (!scheduledDueOn || task.dueOn < scheduledDueOn)
      ? task.dueOn
      : scheduledDueOn;
  let stage: keyof typeof import("./follow-contract").followLabels;
  if (s.order.status === "CANCELLED") stage = "CANCELLED";
  else if (exception) stage = "EXCEPTION";
  else if (!evidence.resultIds.length) stage = "AWAITING_RESULTS";
  else if (!review) stage = "NEEDS_REVIEW";
  else if (!decision.resultsComplete) stage = "AWAITING_RESULTS";
  else if (
    (decision.notification === "REQUIRED" && attempted.outcome !== "REACHED") ||
    (task && task.status !== "COMPLETED") ||
    ((lastReview?.data as FollowData | undefined)?.taskId && !task)
  )
    stage = "FOLLOW_UP";
  else stage = "COMPLETE";
  const active = !["CANCELLED", "EXCEPTION", "COMPLETE"].includes(stage);
  return {
    evidence,
    stage,
    active,
    review,
    exception,
    lastReview,
    decision,
    contact,
    contacts,
    voidedContacts,
    owner,
    assignedOwnerId: ownerId,
    dueOn,
    overdue: active && !!dueOn && dueOn < today,
    task,
    version: events.at(-1)?.version ?? 0,
    events,
  };
}
