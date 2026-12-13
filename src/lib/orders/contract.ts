import { z } from "zod";
import { daySchema } from "../scheduling/calendar";
const text = (n: number) => z.string().trim().max(n);
const id = z.string().min(1).max(200);
const review = { operationKey: z.uuid(), reason: text(500).min(3), reviewed: z.literal(true) };
export const catalogInput = z.strictObject({
  ...review,
  catalogId: text(200),
  version: z.number().int().min(0),
  code: text(40).regex(/^[A-Z0-9][A-Z0-9._-]*$/),
  name: text(160).min(3),
  kind: z.enum(["INTERNAL_TEST", "EXTERNAL_TEST", "REFERRAL"]),
  instructions: text(2000),
  active: z.boolean(),
});
export const createOrderInput = z.strictObject({
  ...review,
  patientId: id,
  encounterId: text(200),
  encounterVersion: z.number().int().min(0),
  catalogVersionId: id,
  eye: z.enum(["OD", "OS", "OU", "NA"]),
  priority: z.enum(["ROUTINE", "URGENT"]),
  indication: text(2000).min(3),
  instructions: text(4000),
  destination: text(300),
  expectedOn: z.union([daySchema, z.literal("")]),
});
const orderReview = {
  ...review,
  patientId: id,
  orderId: id,
  version: z.number().int().positive(),
  basisFingerprint: z.string().length(64),
};
export const resultInput = z
  .strictObject({
    ...orderReview,
    title: text(200).min(3),
    text: z.string().max(12000),
    sourceLabel: text(300).min(3),
    observedOn: z.union([daySchema, z.literal("")]),
    documentId: text(200),
    documentBasis: z.union([z.string().length(64), z.literal("")]),
  })
  .refine(
    (v) => !!v.text.trim() || !!v.documentId,
    "Record result text or link a clean clinical document.",
  );
export const cancelInput = z.strictObject(orderReview);
export const voidResultInput = z.strictObject({ ...orderReview, resultId: id });
export type OrderData = {
  schemaVersion: 1;
  catalog: {
    id: string;
    catalogId: string;
    version: number;
    code: string;
    name: string;
    kind: string;
    instructions: string;
  };
  encounter: {
    id: string;
    version: number;
    status: string;
    createdAt: string;
    clinicalOn?: string | null;
  } | null;
  eye: string;
  priority: string;
  indication: string;
  instructions: string;
  destination: string;
  expectedOn: string;
  orderedBy: { id: string; name: string };
};
