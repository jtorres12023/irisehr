import { z } from "zod";
import { daySchema } from "../scheduling/calendar";
const text = (n: number) => z.string().trim().max(n),
  id = text(200).min(1),
  day = z.union([daySchema, z.literal("")]);
const common = {
  patientId: id,
  orderId: id,
  orderVersion: z.number().int().positive(),
  followVersion: z.number().int().nonnegative(),
  basisFingerprint: z.string().length(64),
  operationKey: z.uuid(),
  reason: text(500).min(3),
  reviewed: z.literal(true),
};
export const followInput = z.discriminatedUnion("kind", [
  z.strictObject({
    ...common,
    kind: z.literal("ASSIGN"),
    ownerId: text(200),
    dueOn: day,
    note: text(2000).min(3),
  }),
  z.strictObject({
    ...common,
    kind: z.literal("REVIEW"),
    note: text(6000).min(3),
    resultsComplete: z.boolean(),
    notification: z.enum(["REQUIRED", "NOT_REQUIRED"]),
    notificationReason: text(1000),
    ownerId: id,
    dueOn: day,
    taskMode: z.enum(["NONE", "CREATE", "KEEP"]),
    taskId: text(200),
    taskVersion: z.number().int().nonnegative(),
    taskTitle: text(160),
    taskNote: text(4000),
    taskDueOn: day,
  }),
  z.strictObject({
    ...common,
    kind: z.literal("CONTACT"),
    reviewId: id,
    channel: z.enum(["PHONE", "IN_PERSON", "LETTER", "OTHER"]),
    outcome: z.enum(["REACHED", "NO_ANSWER", "LEFT_MESSAGE", "DECLINED", "NO_CONTACT_INFO"]),
    occurredAt: z.iso.datetime({ offset: true }),
    recipient: text(300),
    summary: text(4000).min(3),
    communicated: z.boolean(),
    nextDueOn: day,
  }),
  z.strictObject({
    ...common,
    kind: z.literal("EXCEPTION"),
    code: z.enum(["MISSING_RESULTS", "UNREACHABLE", "DECLINED", "OTHER"]),
    note: text(4000).min(3),
  }),
  z.strictObject({ ...common, kind: z.literal("REOPEN"), note: text(2000).min(3) }),
  z.strictObject({
    ...common,
    kind: z.literal("VOID_CONTACT"),
    contactId: id,
    note: text(2000).min(3),
  }),
]);
export const inboxFilters = z.object({
  scope: z.enum(["TEAM", "MINE", "UNASSIGNED"]).catch("TEAM"),
  stage: z
    .enum([
      "ACTIVE",
      "ALL",
      "AWAITING_RESULTS",
      "NEEDS_REVIEW",
      "FOLLOW_UP",
      "COMPLETE",
      "EXCEPTION",
      "CANCELLED",
    ])
    .catch("ACTIVE"),
  overdue: z.enum(["yes", ""]).catch(""),
  q: text(100).catch(""),
  page: z.coerce.number().int().min(1).max(100000).catch(1),
});
export type FollowKind = z.infer<typeof followInput>["kind"];
export type FollowData = {
  note?: string;
  ownerId?: string;
  ownerName?: string;
  dueOn?: string;
  resultsComplete?: boolean;
  notification?: "REQUIRED" | "NOT_REQUIRED";
  notificationReason?: string;
  reviewId?: string;
  channel?: string;
  outcome?: string;
  occurredAt?: string;
  recipient?: string;
  summary?: string;
  communicated?: boolean;
  nextDueOn?: string;
  code?: string;
  contactId?: string;
  taskId?: string;
  taskSnapshot?: unknown;
};
export const followLabels = {
  AWAITING_RESULTS: "Awaiting results",
  NEEDS_REVIEW: "Needs clinician review",
  FOLLOW_UP: "Patient / clinical follow-through",
  COMPLETE: "Follow-through complete",
  EXCEPTION: "Closed with exception",
  CANCELLED: "Cancelled",
};
