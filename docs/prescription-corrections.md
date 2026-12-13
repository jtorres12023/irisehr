# Prescription correction safeguards — Phase 13A

Status: Complete for synthetic development. Next: **13B contact lens fitting episodes**. Clinical production readiness and controlled pilots remain in later phases.

## Workflow

Open a final prescription and expand **Correct this prescription**. An active practice optometrist can:

- **Issue a replacement:** review prefilled eye-specific values, instructions, expiration and any shortened-validity reason; enter a correction reason and explicitly acknowledge review. Issuance uses the existing spectacle/contact lens validation. Patient and prescription type are fixed to the original. The replacement is a new attributed final prescription with its own pending paper release.
- **Void without replacement:** enter a reason and acknowledge review. The original remains available as a historical record.

Technicians can read correction history. Front-desk staff retain their existing release authority; correction reasons and clinical editing are not exposed through the disposition metadata used for handoff checks. Print access continues to follow existing chart permissions.

Corrections are permanent. To correct a replacement, open that replacement and create another correction. A voided or superseded prescription cannot be corrected again. The linked original/replacement timeline preserves the whole chain. Independent prescription issuance does not automatically supersede other prescriptions for the patient.

## States and preserved evidence

| State      | Meaning                                                                  |
| ---------- | ------------------------------------------------------------------------ |
| Current    | No outgoing correction; expiration has not passed in the clinic timezone |
| Expired    | No outgoing correction; the clinic date is after the expiration date     |
| Superseded | An attributed replacement correction points to a new prescription        |
| Voided     | An attributed void correction ends this prescription                     |

Expiration is inclusive of the printed date. Correction state takes precedence over expiration. There can be multiple independently issued current prescriptions; this phase does not infer a single preferred prescription.

The issued parameters, patient/practice/provider snapshot, original exam handoff, signature attribution and original dates are never updated. Existing paper acknowledgment/refusal evidence remains attached to the original and never transfers to the replacement. A replacement snapshot links back to the reviewed original; it does not claim a new exam review or copy the old exam handoff as newly reviewed evidence.

The prescription document shows its current lifecycle status inside the printed article, including correction reason, actor, timestamp and linked replacement when present. Historical copies carry an explicit warning and omit the unsigned receipt form. The historical release evidence remains visible. Only current prescriptions accept new release evidence. The chart and prescription list show validity separately from release status; existing checkout counts/queue filters include only current unreleased prescriptions.

## Concurrency and access

Immutable correction events and minimal handoff dispositions commit atomically with replacement issuance, audit events and a durable retry result. Application checks and database constraints/triggers enforce one outgoing correction, one incoming replacement relationship, matching patient/type, active clinician attribution and paired dispositions. Original prescriptions, releases, correction events, dispositions and retry records reject update/delete.

A shared prescription lock serializes release and correction. The reviewed fingerprint covers the original issued record and release evidence; a newly recorded release makes an earlier correction review stale. The client keeps entered values after a failed submission and clears its review checkbox after values or reviewed evidence change. Reload and review the latest evidence after a stale-review error. An unchanged retry uses the same actor-scoped operation key and returns the original result; reusing the key with different contents is rejected. Competing corrections cannot branch the same original.

Access is checked against current active membership and user state, tenant scope and portal restrictions. Full correction history requires clinical chart access. The metadata-only disposition table lets staff validate release status without reading correction reasons.

## Export and implementation

The patient ZIP retains schema-7 `record.json` with an additive, independently versioned `prescriptionLifecycle` section (`schemaVersion: 1`): per-prescription states, original/replacement relationships, reasons, actor IDs/names, timestamps and reviewed fingerprints. Original prescriptions and release records remain in the existing `prescriptions` array. Their captured rows and lifecycle metadata share one repeatable-read transaction, preventing mixed pre/post-correction states within that evidence. Existing original signed encounter PDFs are preserved.

Migrations **52–53** are additive and require Prisma client regeneration. They add `PrescriptionCorrection`, `PrescriptionDisposition` and `PrescriptionCorrectionOperation`, tenant/role policies, immutable-record triggers, correction/release guards and the relation used by existing checkout queries. No data reset or original record rewrite is required.

Contact lens trials, fitting episodes and finalization work follow in **13B–13C**. This phase does not add prescribing policy, automatic patient notifications, a new release queue, physical device requirements or a controlled pilot.
