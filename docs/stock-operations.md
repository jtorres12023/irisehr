# Counts, adjustments and transfers · Phase 9C

Open **Inventory → an item → Counts & stock operations**. Administrators manage operations; other staff retain readable stock balances, movement provenance and attributed history. Practice membership is revalidated before each write. Patient portal accounts cannot access inventory.

## Posting stock changes

Select a tracked location with a recorded opening balance. An unknown opening is not a zero balance. Reactivate inactive catalog items before posting. Quantities are whole units defined by the catalog; a box or multipack stays that explicit stock unit.

- **Cycle count:** record the observed quantity, including zero. Preserve the reviewed book quantity and observation; append their signed difference. A matching count still records a zero-difference movement as evidence.
- **Stock adjustment:** add or remove a reasoned quantity, optionally linked to an original movement from the same stock record. This corrects the stock ledger while retaining the original opening or receipt.
- **Damaged stock:** remove goods from usable stock with a reason. Stock cannot become negative.
- **Location transfer:** confirm goods have moved, then post one equal outbound/inbound pair atomically. Both locations must track the same item with known openings. This is an immediate transfer; reservations, shipment tracking and in-transit receiving are outside this phase.
- **Supplier return:** choose an original received delivery and a supplier return reference. The net unreturned delivery quantity limits returns across every location, including transferred stock. On-hand stock at the selected location must also cover the return. Each entry concerns one item/delivery; references remain reserved after reversals.
- **Reverse an operation:** select an unreversed 9C operation from its original source location and explain the correction. Append full compensating movements; retain both records. Transfers reverse both legs atomically and require enough stock at the destination. An operation may be reversed once; reversals themselves cannot be reversed.

Every posting requires a source/reason and explicit review. Optional stock references are unique per source stock record; supplier return references additionally remain unique per supplier. References are normalized to uppercase. Use operational notes rather than patient information.

Operations post on the current clinic date in the practice timezone. Backdating and future dating are not supported: the count compares against the current complete ledger. Reviewed fingerprints bind the catalog, location setup, movements, operations, received deliveries, practice date and timezone. Concurrent changes reject the stale action and keep its local draft for review. Unchanged retries use the same operation key and return the original result.

## History and accounting boundaries

The item ledger includes every signed movement with original item/unit/location descriptions, source/reason, actor, effective date and recording time. The operations page separately paginates attributed counts, before/after quantities, transfer pairs, receipt provenance, correction sources and compensating records. Balances sum the complete ledger independently of displayed pages; there is no editable quantity cache.

Stock adjustments linked to an opening or receipt do not edit those original documents. Supplier returns reduce on-hand stock and increase the net-returned quantity displayed for that location. Gross purchase-order received quantities, delivery costs and completed order states remain unchanged. Returns do not reopen purchase orders, create replacement orders, create supplier credits/refunds or post accounting entries. Receipt-cost/document corrections and supplier credits require their own later purchasing/accounting workflow.

## Data and integrity

`InventoryOperation` is an immutable, practice-isolated header preserving the reviewed book/observation, reason, actor, request fingerprint and complete movement legs. Signed `InventoryMovement` entries reference their operation. Counts preserve zero deltas; adjustments/damage/returns use one movement; transfers use balanced pairs; reversals invert the original movements. Shared inventory transaction locking serializes changes with catalog/opening/receiving actions. Per-stock database locks also protect operation decrements; receipt-specific advisory locks validate aggregate return limits without granting edits to immutable receipt evidence.

Database checks enforce same-item scoped sources/destinations, receipt item/supplier linkage, nonnegative balances, count differences, exact transfer/reversal quantities, unique request/reference/reversal keys and immutable records. A deferred constraint rejects incomplete or unbalanced operation transactions. Writes append existing inventory/audit history and bump affected stock versions atomically. Two additive migrations add these records and correct receipt locking; existing openings, receipts and purchasing terms remain preserved.

## Verification and next work

Automated/database coverage includes zero counts, linked corrections, damage, transfer conservation, unknown/different-item destinations, depleted-stock reversal rejection, single compensation, net return limits across locations, preserved purchase-order facts, stale receipts/counts, unchanged retries and competing decrements, reserved references, inactive items, current-date/whole-unit/review requirements, membership/practice/portal permissions, immutable/deferred database evidence and pagination beyond 20 records. Browser coverage exercises counts, paired transfers, reversals, returns, retained stale drafts, readonly staff access and narrow-screen layout.

[9D replenishment and inventory reporting](inventory-reporting.md) is implemented, including thresholds, reorder suggestions, lot/expiry attribution and reviewed CSV counts. Operations can now choose an explicit lot bucket; transfers/reversals preserve original lot evidence and cannot silently consume other buckets. [10A reporting definitions and access](reporting.md) is also implemented. [10B financial operations reports](financial-reporting.md) is also implemented. Next is **10C: inventory and staff operations reporting**. Reporting (10) and accounting (11) remain ahead of optional timekeeping (8.2); dispensing/reservations remain 13D. Physical devices, live supplier connections and controlled pilots remain in later phases.
