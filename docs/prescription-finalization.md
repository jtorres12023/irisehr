# Prescription finalization and release follow-through — Phase 13C

Status: Complete for synthetic development. Next: **13D optical dispensing and fulfillment**.

## Clinician finalization

From a contact lens fitting, choose **Review final prescription**. An active practice optometrist explicitly selects one current active trial version for OD and one for OS, reviews follow-up evidence for each selected trial version or records why no follow-up is used, and confirms every final lens field, instructions, expiration and any shortened-validity reason. Final values are prefilled only after selecting a source trial. A change to those values requires a separate adjustment explanation. Explicit final review and a finalization reason are required.

This is a workflow safeguard, not an automatic clinical eligibility decision. A follow-up outcome does not automatically approve or prohibit issuance; the clinician reviews its actual evidence and records their decision. Existing final prescription validation and trial optical-format checks are reused. Over-refraction observations remain recorded evidence and are not automatically converted into final lens values. Both eyes are required by the existing final contact lens prescription format.

Only Open or Closed fitting episodes can be reviewed for finalization. Paused episodes require an explicit status change; Entered-in-error episodes remain terminal. Closing a fitting alone never issues a prescription. Issuance does not automatically close a fitting, schedule follow-up, dispense stock or record final prescription delivery.

A fitting can have one original finalization. The new immutable final prescription retains its fitting ID/version, selected trial versions and original fields, follow-up evidence or absence reasons, source fingerprint, actual reviewer and finalization/adjustment reasons. The finalization record links it to the fitting. Later fitting changes leave this prescription intact and display a changed-after-issuance notice. Its current/expired/voided/superseded state is shown beside the fitting link. Use the existing attributed prescription correction/replacement workflow for subsequent changes, including when the original prescription was voided; finalizing the same episode again is blocked.

Finalization serializes with fitting edits using the same episode lock. Stale episode versions, changed/voided follow-up evidence, wrong-eye/trial references and competing issuance are rejected. The clinician form keeps draft values on failure, protects unsaved navigation and retains the evidence version originally reviewed. Reload and review current evidence after a stale-review error. Unchanged actor-scoped retries return the original prescription; reusing a retry key with different contents fails. Prescription creation, finalization and audit evidence commit or roll back together.

## Staff release queue

Open **Release queue** from the clinical prescription list, **Prescription releases** from Work queues, or the nonclinical staff sidebar. Staff with the existing patient-work permission can find a patient by full name or MRN, filter spectacle/contact lens prescriptions, and switch between **Awaiting paper release** and **Delivery recorded**. Results are paginated in groups of 25 with complete matching counts. Pending work is ordered by oldest issuance first.

The queue includes only current final prescriptions. Expired, voided and superseded prescriptions are excluded. Trial lens handoffs never enter this queue. Existing checkout counts and queue filters continue using current unreleased prescriptions.

Choose **Review and release** to see the original issued prescription and its current validity status. The staff handoff view exposes the issued patient/practice/provider snapshot and final prescription document fields, without fitting notes, clinician finalization reasons, copied exam findings or broader chart access. Front-desk staff cannot open the clinical fitting, finalization or prescription chart views. Clinical roles retain their source-evidence and correction-history views.

Give the paper prescription to the patient before recording acknowledgment. Record the retained signed scan/document reference or the details of refusal, then explicitly confirm delivery and retained evidence. The existing immutable `PrescriptionRelease` records PAPER method, outcome, evidence, actual witness and UTC time. The handoff view shows the original witness name retained in its audit evidence, with witness ID as a fallback for historical records lacking an audit name. Refusal is distinct from signed acknowledgment; it does not mean that the paper prescription was withheld.

Printing or saving a PDF never records release. A fitting trial handoff never satisfies final prescription release. Delivery is a separate, attributable step after issuance.

## Consistent documents and retained evidence

The clinical and staff handoff pages use the same issued prescription document component. It displays final versus trial context, current/expired/voided/superseded state, pending versus recorded paper release, and acknowledgment/refusal outcome and timestamp when present. Issuance dates use the clinic timezone; expiration remains the original inclusive date. Historical copies carry an explicit warning and cannot accept new release evidence. The unsigned receipt block is shown only for current unreleased prescriptions. Responsive tables preserve access to lens columns on narrow screens, and the same status is retained in print.

Clinical views additionally expose fitting review provenance and original/replacement correction reasons. The staff view uses disposition metadata for replacement links without exposing clinical correction reasons. Direct historical handoff URLs retain original delivery evidence and link to replacements where applicable.

Release uses the same prescription lock as correction/void. A stale delivery form cannot overwrite an already recorded release or release a prescription corrected while it was open. The form retains failed drafts; unchanged actor-scoped retries safely return the original delivery result, while changed retry contents are rejected. Current active role/tenant/portal checks are enforced on every request. All UI release submissions require explicit delivery confirmation and same-origin server actions.

Patient record schema 7 retains the original prescriptions, issued snapshots and release records. Its independently versioned `contactLensFittings` section gains full immutable finalization records and per-episode finalization/current prescription summaries alongside the unchanged trial history. The final prescription's `issuedSnapshot.fittingSource` preserves exact reviewed source evidence and differences from final values. These records share the existing repeatable-read export capture. Original signed encounter snapshots/PDFs and issued prescription rows are not rewritten. Finalization appears in patient Activity; queue/handoff views are access events and do not advance the last clinical-change stamp.

## Implementation and limits

Additive migration **56** introduces `ContactLensFinalization` and `PrescriptionReleaseOperation`, actor/tenant/clinical policies, immutable-record triggers, unique episode/issuance/retry keys, source/patient foreign keys and direct finalization guards. Apply migrations and regenerate Prisma; no reset is required. Finalization guards verify the current eligible fitting, exact eye-specific active trial versions, unvoided follow-up references or documented absence, and matching immutable source on the new unreleased contact lens prescription.

The existing standalone final prescription form remains available for prescriptions not issued from a structured fitting. This phase does not retrospectively assign fitting evidence to those records or require a fitting for spectacle prescriptions. Fitting closure and prescription correction remain explicit independent actions. Delivery supports paper; no portal delivery, email/SMS automation, lab connection, stock fulfillment, payment posting or controlled pilot is introduced. Follow the existing 13B complete-history bounds; physical-device and clinical production readiness work remain later.
