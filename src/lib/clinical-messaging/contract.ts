import { z } from "zod";
const text = (max: number) => z.string().trim().max(max),
  id = text(200).min(1),
  key = z.uuid(),
  body = z
    .string()
    .max(10000)
    .refine((s) => s.trim().length >= 3, "Enter a message of at least three characters.");
export const topics = ["GENERAL", "FOLLOW_UP", "PRESCRIPTION", "SYMPTOMS"] as const;
export const demoPolicy = {
  enabled: false,
  responseExpectation:
    "Demo default: the practice aims to respond within two clinic business days. This is not a monitoring guarantee.",
  urgentGuidance:
    "Do not use portal messages for emergencies or urgent concerns. Contact the practice directly for urgent concerns; use your local emergency services for an emergency.",
};
export const policyInput = z.strictObject({
  operationKey: key,
  version: z.number().int().nonnegative(),
  enabled: z.boolean(),
  responseExpectation: text(2000).min(10),
  urgentGuidance: text(2000).min(10),
  reason: text(2000).min(3),
  reviewed: z.literal(true),
});
export const patientMessageInput = z
  .strictObject({
    operationKey: key,
    conversationId: text(200),
    publicVersion: z.number().int().nonnegative(),
    subject: text(160),
    topic: z.enum(topics),
    body,
    policyId: id,
    policyFingerprint: z.string().length(64),
    selfAttested: z.literal(true),
  })
  .superRefine((d, c) => {
    if (!d.conversationId && (d.subject.length < 3 || d.publicVersion !== 0))
      c.addIssue({
        code: "custom",
        message: "Enter a subject for a new conversation.",
        path: ["subject"],
      });
  });
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (s) =>
      !Number.isNaN(Date.parse(s + "T00:00:00Z")) &&
      new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s,
    "Choose a valid date.",
  );
export const staffMessageInput = z.strictObject({
  operationKey: key,
  patientId: id,
  conversationId: id,
  version: z.number().int().positive(),
  basisFingerprint: z.string().length(64),
  kind: z.enum(["REPLY", "NOTE", "ROUTE", "RESOLVE", "REOPEN"]),
  body,
  ownerId: text(200),
  team: z.enum(["TECHNICIANS", "OPTOMETRISTS"]),
  dueOn: z.union([z.literal(""), date]),
  reviewed: z.literal(true),
});
export type PolicySnapshot = {
  id: string;
  version: number;
  enabled: boolean;
  responseExpectation: string;
  urgentGuidance: string;
};
export const policySnapshot = (p: PolicySnapshot): PolicySnapshot => ({
  id: p.id,
  version: p.version,
  enabled: p.enabled,
  responseExpectation: p.responseExpectation,
  urgentGuidance: p.urgentGuidance,
});
