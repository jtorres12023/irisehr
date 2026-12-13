# Optical dispensing and fulfillment — Phase 13D

Status: Complete for the synthetic, manual fulfillment baseline. Open **Optical orders** in the sidebar, or **New optical quote** from a current prescription's staff handoff. Patient charts also link to the patient's optical orders. The queue supports patient name/MRN, status filters and 25-row pagination.

## Staff workflow

1. Choose the patient and a current final spectacle or contact lens prescription. Trial fitting records cannot authorize an order. Select the fee schedule, products, eye, whole quantities, billing services, responsibility and optional stock/lot. Enter frame, lens design/material, PD, fitting heights and manual lab instructions as appropriate.
2. Save a **quote**. This preserves reviewed prices and selections without posting a sale or reserving stock. Revise it while it remains a quote. Effective catalog fees determine prices; quotes retain their saved fees until explicitly revised. Quote validity is editable.
3. **Issue** after reviewing the prescription, measurements, fees and available stock. Issuance atomically creates/reviews/issues a linked billing invoice and reserves the selected stock buckets. Patient responsibility and insurance-pending responsibility remain explicit. This does not collect payment or assert insurance benefits.
4. Download the **manual lab packet**, record manual lab processing/reference when applicable, then mark the order **ready**. The packet contains issued prescription details, selected products and measurements without customer prices. Staff manually deliver it to the lab; downloading it does not transmit, record lab acceptance or release the patient's prescription.
5. Record **delivery** with a reference and reason. Stock holds are released and exact selected whole units leave inventory in the same transaction. Final paper-prescription acknowledgment/refusal remains a separate workflow.

For spectacle lens production, issue requires lens design/material and bilateral monocular PD; nonstock lenses also require a manual lab name. Staff must compare SKU, parameters, eye and quantities against the final prescription. No lens matching, cylinder transposition or box/lens conversion is inferred. For example, two contact-lens boxes consume two boxes, irrespective of lenses per box. Expired lots cannot be issued/delivered.

## Cancellation, return and remake

Quotes can be cancelled without financial effects. An administrator reviews issued cancellations and full-order returns. Cancellation before delivery voids the invoice and releases holds; it does not add stock that never left inventory.

A full-order return voids the original invoice through the existing billing correction workflow. Each original stock line has a separate **return to original stock** choice. Only selected lines restore physically received usable stock to the original location/lot through exact original-movement reversals. Unselected goods remain consumed. Existing payment allocations are reversed to unapplied patient credit; no cash/card refund is sent. Existing claim, remittance and closed-period restrictions can block correction, rolling back the entire optical action.

A **linked remake quote** preserves the original order and separately reviews fees and stock. Select configured zero-price warranty services when appropriate; a remake is not automatically free. It issues/reserves/delivers as a separate order. Returning the original goods and reversing the original sale remain explicit actions. Partial fulfillment and partial financial returns are outside this baseline.

## Inventory, billing and accounting

Availability distinguishes on-hand, reserved and available units, including exact lots and unassigned buckets. Competing orders and other stock removals cannot consume held stock. Counts, damage, transfer and lot reattribution retain reservation protection. Issuance posts the reviewed invoice; physical delivery posts the stock movement. Their source evidence is linked in order history.

Accounting administrators review invoice financial sources through existing billing source posting. Optical delivery/stock-return events additionally expose **OPTICAL_EVENT** cost sources. Known FIFO costs generate reviewed cost-of-goods-sold/inventory lines; unknown costs or missing policy/mapping block posting instead of becoming zero. Restocked returns reverse the original posted movement cost and original mapping. Nonstock manual lab charges are customer fees, not supplier expenses: this phase does not infer lab cost or supplier accounts payable.

New demo accounting initialization includes expense account 5000 and the OPTICAL_COGS mapping to inventory account 1200. Existing configured charts are preserved: an administrator must add the appropriate expense account/mapping under the practice's policy. Unposted or blocked optical cost sources participate in reconciliation and period-close controls. Accounting remains explicitly reviewed; delivery does not automatically post a journal.

## Attribution, access and safeguards

Front desk, optometrists and administrators can manage optical quotes and normal fulfillment. Issued financial cancellations/returns require administrator billing-adjustment authority. Technicians and portal users cannot access optical financial records or financial Activity details. Only accounting administrators see cost review links. Actual active tenant membership is checked alongside UI permissions.

Quotes and actions preserve immutable attributed events, before/after snapshots, stock/billing references and retry keys. Changed prescription, stock, account or order evidence requires another review and keeps the entered draft. Voided, superseded or expired prescriptions block issue, production packets and delivery; cancellation/return remains available to resolve existing obligations. Use cancellation and a new current-prescription quote when a prescription changes after issuance.

Database policies and deferred guards enforce tenant/patient relationships, event sequence, holds, physical delivery/return evidence and linked invoice consistency. General invoice voiding cannot orphan an optical reservation; use the optical cancellation/return action. Shared patient, inventory and prescription locks serialize competing mutations. Patient record schema 7 adds optical schema-1 orders, events and reservations within the captured record; access remains billing-role scoped. Read/download audits do not advance the clinical last-change stamp.

Complete-history safeguards reject oversized reads instead of silently truncating: 1,000 events per displayed order; 1,000 orders/5,000 events per patient export; selectors allow 100 current prescriptions and 1,000 stock positions. Larger practices need a later scalable selector/history pass. Orders have at most 20 lines.

## Delivery and limits

Additive migrations 57–61 introduce the optical ledger/reservations and accounting/effect guards. Prisma generation and migration deployment preserve existing records. See [verification](verification.md) for focused evidence.

This baseline does not add automatic tax/discount calculations, insurance benefit estimation, live lab/supplier ordering, scanning or physical-device validation. Lab transmission is deferred to 22E; controlled readiness remains in later phases. Phase 13 is complete for its scheduled baseline. Next: **14A orders and manual result association**.
