import { z } from "zod";
import type { InvoiceDraft } from "../billing/contract";
const id = z.string().min(1).max(200),
  text = (n: number) => z.string().trim().max(n);
export const lineInput = z.strictObject({
  id: z.uuid(),
  category: z.enum(["FRAME", "LENS", "CONTACT_LENS", "SERVICE"]),
  description: text(200).min(2),
  eye: z.enum(["OD", "OS", "OU", "NA"]),
  serviceId: id,
  quantity: z.number().int().min(1).max(999),
  stockId: text(200),
  lotId: text(200),
  responsibility: z.enum(["PATIENT", "INSURANCE_PENDING"]),
});
const measurement = z.union([
  z.literal(""),
  text(12).refine(
    (s) => /^\d+(\.\d{1,2})?$/.test(s) && Number(s) > 0 && Number(s) <= 100,
    "Enter a positive measurement in mm, up to 100.",
  ),
]);
export const selections = z.strictObject({
  frame: text(300),
  lensDesign: text(200),
  material: text(200),
  coating: text(200),
  tint: text(200),
  pdOD: measurement,
  pdOS: measurement,
  heightOD: measurement,
  heightOS: measurement,
  labName: text(200),
  labInstructions: text(2000),
});
const common = { operationKey: z.uuid(), reason: text(500).min(3), reviewed: z.literal(true) };
export const quoteInput = z.strictObject({
  ...common,
  id: text(200),
  version: z.number().int().nonnegative(),
  patientId: id,
  prescriptionId: id,
  feeScheduleId: id,
  validUntil: z.iso.date(),
  responsibilityNote: text(1000).min(3),
  notes: text(2000),
  selections,
  lines: z.array(lineInput).min(1).max(20),
  remakeOfId: text(200),
  remakeVersion: z.number().int().nonnegative(),
});
export const actionInput = z.strictObject({
  ...common,
  id,
  version: z.number().int().positive(),
  basisFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  kind: z.enum(["ISSUE", "IN_LAB", "READY", "DELIVERED", "CANCEL", "RETURN"]),
  reference: text(200),
  restockLineIds: z.array(z.uuid()).max(20),
});
export type QuoteInput = z.infer<typeof quoteInput>;
export type OpticalLine = z.infer<typeof lineInput> & {
  itemSnapshot: Record<string, unknown> | null;
};
export type OpticalData = {
  schemaVersion: 1;
  prescription: Record<string, unknown>;
  prescriptionBasis: string;
  validUntil: string;
  selections: z.infer<typeof selections>;
  lines: OpticalLine[];
  invoiceData: InvoiceDraft;
  totalMinor: number;
  notes: string;
};
export const opticalFilters = z.object({
  patient: z.string().max(200).default(""),
  q: z.string().trim().max(100).default(""),
  state: z
    .enum([
      "ACTIVE",
      "ALL",
      "QUOTE",
      "ORDERED",
      "IN_LAB",
      "READY",
      "DELIVERED",
      "CANCELLED",
      "RETURNED",
    ])
    .default("ACTIVE"),
  page: z.coerce.number().int().min(1).max(100000).default(1),
});
