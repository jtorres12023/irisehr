import { z } from "zod";
import { createOrderInput } from "../orders/contract";
const text = (n: number) => z.string().trim().max(n),
  id = text(200).min(1);
export const referralInput = createOrderInput.omit({ destination: true }).extend({
  destination: z.strictObject({
    name: text(200).min(3),
    specialty: text(160).min(3),
    address: text(1000),
    phone: text(100),
    fax: text(100),
  }),
  requestedRecords: text(3000),
});
const common = {
  patientId: id,
  referralId: id,
  version: z.number().int().positive(),
  basisFingerprint: z.string().length(64),
  operationKey: z.uuid(),
  reason: text(500).min(3),
  reviewed: z.literal(true),
};
export const referralActionInput = z.discriminatedUnion("kind", [
  z.strictObject({
    ...common,
    kind: z.literal("PACKET_PREPARED"),
    documentIds: z.array(id).max(10),
    encounterIds: z.array(id).max(5),
  }),
  z.strictObject({
    ...common,
    kind: z.literal("DISPATCH_RECORDED"),
    packetId: id,
    channel: z.enum(["FAX", "MAIL", "HANDOFF", "OTHER"]),
    occurredAt: z.iso.datetime({ offset: true }),
    recipient: text(300).min(3),
    reference: text(500).min(3),
    confirmed: z.literal(true),
  }),
  z.strictObject({
    ...common,
    kind: z.literal("DISPATCH_VOIDED"),
    dispatchId: id,
    note: text(2000).min(3),
  }),
  z.strictObject({
    ...common,
    kind: z.literal("CLOSED"),
    mode: z.enum(["COMPLETED", "EXCEPTION"]),
    note: text(4000).min(3),
  }),
  z.strictObject({ ...common, kind: z.literal("REOPENED"), note: text(2000).min(3) }),
]);
export type ReferralKind = z.infer<typeof referralActionInput>["kind"];
export type ReferralData = {
  schemaVersion: 1;
  destination: z.infer<typeof referralInput>["destination"];
  requestedRecords: string;
};
export type ReferralEventData = {
  referral?: unknown;
  packetId?: string;
  sha256?: string;
  channel?: string;
  occurredAt?: string;
  recipient?: string;
  reference?: string;
  confirmed?: boolean;
  dispatchId?: string;
  note?: string;
  mode?: string;
  reviewId?: string | null;
  exceptionId?: string | null;
};
export const referralLabels = {
  NEEDS_PACKET: "Packet not prepared",
  READY_TO_SEND: "Packet prepared — dispatch unconfirmed",
  AWAITING_RESPONSE: "Awaiting outside response",
  NEEDS_REVIEW: "Outside response needs review",
  FOLLOW_UP: "Patient / clinical follow-through",
  READY_TO_CLOSE: "Ready for clinician closure",
  CLOSED: "Closed",
  CANCELLED: "Cancelled",
};
export const referralFilters = z.object({
  scope: z.enum(["TEAM", "MINE", "UNASSIGNED"]).catch("TEAM"),
  stage: z
    .enum([
      "ACTIVE",
      "ALL",
      ...(Object.keys(referralLabels) as [
        keyof typeof referralLabels,
        ...(keyof typeof referralLabels)[],
      ]),
    ])
    .catch("ACTIVE"),
  overdue: z.enum(["yes", ""]).catch(""),
  q: text(100).catch(""),
  page: z.coerce.number().int().min(1).max(100000).catch(1),
});
