# Clinical orders and manual result association — Phase 14A

Status: Complete for the synthetic manual-entry baseline. Open **Orders & results** in the patient's chart, or **Test orders & results** from an exam. The exam link preselects that exact visit, including an older visit outside the recent-100 selector.

## Catalog and ordering

Administrators configure the **Test order catalog** in Practice settings. Each local definition has a stable code, name, internal/external test type, instructions and active status. Every change appends an attributed catalog version with a reason. Retiring or renaming a definition preserves prior orders and prevents use of stale/inactive versions for new orders. Codes cannot be reused for another definition.

Only optometrists place orders. Select a current active catalog item, explicit eye/laterality, clinical indication, priority and optional expected-result date. An external test requires its destination. Review the optional exam binding or explicitly choose a patient-level order without an exam. Ordering captures the catalog version, original instructions, clinician and exact visit version/status. It does not edit the exam, including signed snapshots or PDFs.

Orders appear in a patient-scoped, paginated list with **Awaiting results**, **Results received — awaiting clinical review**, and **Cancelled** filters. A recorded priority or expected date does not dispatch an urgent alert, generate a task, book testing or transmit an outside request. Staff arrange those steps separately in this baseline.

## Manual result receipt

Optometrists and technicians record result receipts against an existing order. Enter a title, identified manual/outside source, optional observed date and original text, and/or select a clean clinical document. Observation dates are date-only values; an unknown date remains blank rather than becoming the receipt date. Text preserves original whitespace, qualitative descriptions and unsupported values; the system does not convert or interpret results.

Documents must belong to the same patient/practice, be classified clinical and have **CLEAN** status. Uploads use the existing chart Documents workflow and remain quarantined until the scanning worker clears them. This phase does not bypass scanning or introduce another upload/storage path. Insurance documents, quarantined/rejected files, other patients' files and files whose bytes fail the existing SHA-256 integrity check cannot be linked. Selected document metadata is fingerprinted so a change after staff review requires a reload and another review.

A receipt retains the original document ID/name/type/size/hash/clean-state evidence and the actor/time. Later unavailability does not delete that evidence or change it into a review. Download eligibility still follows current document status and integrity checks; an unavailable linked document is identified in the order view.

## Corrections and cancellation

Only optometrists mark a result **entered in error**, with an explicit review and reason. Original text, document evidence and attribution remain visible; add a corrected receipt separately. If no current receipts remain, the order returns to Awaiting results. Correcting one of several receipts does not remove the others.

Only optometrists cancel orders. Cancellation is terminal, attributed and preserves the original instructions, all results and history. It does not assert review or notification. Create a new order when the original request needs replacement. Results cannot be appended to a cancelled order.

## Safety, history and export

Actual active membership, clinical authority, tenant and portal exclusions are checked in services and database policies. Administrative catalog permission alone does not grant access to patient orders. Front desk and portal users cannot access this clinical workspace. Patient/visit/order/document relationships are validated at the service and database boundary; same-practice wrong-patient links are rejected.

Patient locks serialize changes. Reviewed order versions and source fingerprints reject stale/competing actions, while action failures keep entered drafts. Actor-scoped retry keys replay unchanged successful submissions and reject changed payloads. Immutable catalog/result/event rows, immutable order instructions and deferred exact before/after/result evidence prevent silent rewriting or partial order changes. Order history retains the reason and actor for receipt, correction and cancellation.

Changes appear in patient Activity with a link to the order and reason. Viewing orders creates an access audit without advancing the latest clinical-change stamp. Record schema 7 adds `clinicalOrders` schema 1 containing all original orders, results and events, captured with the patient/encounter/document snapshot in the existing repeatable-read export transaction. Existing signed PDFs and other clinical records are preserved.

Lists use 25-row pagination with complete filtered counts. Complete-history bounds reject oversized reads rather than silently truncate: 500 catalog definitions/5,000 catalog versions; 1,000 events/results per selected order; 1,000 clean documents in the selector; 1,000 orders/5,000 events/results per patient export. The recent-100 exam selector explicitly adds a requested older visit. A history slot is reserved for cancellation near the per-order mutation limit. Larger datasets need a later selector/history scaling pass.

Additive migration **62** introduces the order/catalog/result/event tables, tenant/role policies, original-record guards and atomic evidence constraints. Existing records are not reset. See [verification](verification.md).

## Next phase

[14B review and patient follow-through](order-follow-through.md) is complete and adds the inbox, source-bound clinician acknowledgment, independent manual communication evidence, overdue ownership and clinical task integration. Receipt alone does not complete those responsibilities. [14C](referrals-outside-records.md) is complete and covers referrals/outside records, selected packets and explicit closure. Structured interfaces, device ingestion and external transport remain later adapters; this phase performs no outside transmission, hardware validation or controlled pilot.
