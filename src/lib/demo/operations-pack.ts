import { z } from "zod";
import { digest } from "./manifest";
import type { FoundationBundle } from "./foundation-plan";
import { clinicalPlan, type ClinicalPack } from "./clinical-pack";
import { catalogPlan, type Catalog } from "./catalog";
export const operationsSchema = z.strictObject({
  schemaVersion: z.literal(1),
  packId: z.string().regex(/^[a-z][a-z0-9-]{1,80}$/),
  packVersion: z.string(),
  phase: z.literal("16.1E"),
  authorship: z.literal("AUTOMATED_FICTIONAL"),
  environment: z.literal("LOCAL_SIMULATION"),
  workflowVersion: z.literal(1),
  workflowFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  patients: z.array(z.string()).length(12),
  controls: z.strictObject({
    externalDelivery: z.literal(false),
    realMoneyMovement: z.literal(false),
    backdateAuditOrPostings: z.literal(false),
    overwriteStaffEdits: z.literal(false),
  }),
  stories: z.array(z.string()).min(7),
});
export type OperationsPack = z.infer<typeof operationsSchema>;
export function operationsPlan(
  pack: OperationsPack,
  b: FoundationBundle,
  clinical: ClinicalPack,
  catalog: Catalog,
) {
  const d = clinicalPlan(clinical, b),
    c = catalogPlan(catalog, b),
    fingerprint = digest({ pack, clinical: d.datasetId, catalog: c.datasetId });
  if (
    new Set(pack.patients).size !== 12 ||
    pack.patients.some((k) => !clinical.stories.some((s) => s.key === k))
  )
    throw Error("Operational stories must reference the twelve authored clinical patients.");
  return {
    datasetId: "operations-" + digest({ foundation: b.plan.datasetId, fingerprint }).slice(0, 28),
    packId: pack.packId,
    packVersion: pack.packVersion,
    manifestFingerprint: fingerprint,
    practiceId: d.practiceId,
    dependencies: [b.plan.datasetId, c.datasetId, d.datasetId],
    anchorOn: b.plan.anchorOn,
  };
}
