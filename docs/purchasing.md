# Purchasing and receiving · Phase 9B

Open **Inventory → Purchasing & receiving**. Administrators maintain suppliers, manual purchase orders, unit costs and delivery receipts. Other staff continue to see inventory quantities and stock movements, without purchasing prices, private supplier contacts or receipt review notes.

## Suppliers and manual orders

Supplier records include a practice-unique code, name, contact details, address, operational notes and active status. Codes and purchase order references normalize to uppercase and stay reserved when records are inactive or cancelled. Every change requires a reason and current version. Inactive suppliers cannot be used for new orders or deliveries until explicitly reactivated.

Create a draft purchase order with a reference, active supplier, receiving location and tracked stock items. Each stock position appears once per order, with a positive whole stock-unit count and explicit nonnegative USD unit cost. Zero is a known cost rather than an unknown price. Use the catalog stock unit: a box is ordered and received as a box, not implicitly converted into individual lenses. Track an item at the receiving location first. Orders support up to 50 lines; costs and totals use exact integer cents and the existing supported monetary limits. Tax, freight, currency conversion and supplier payment are outside this workflow.

Saving a draft does not change stock or outstanding quantities. Save local edits before reviewing activation; unsaved edits cannot be activated accidentally. Explicitly activate the saved order after reviewing its current supplier, catalog, quantities and costs. Activation preserves immutable original terms, item descriptions and supplier/location snapshots, fixes the SKU/unit identity, and creates active outstanding order quantities. It does **not** email or submit an order to a supplier. Manual communication or a later live integration remains separate.

## Partial delivery receipts

An open order can receive some or all outstanding lines. Select delivered lines, enter their whole stock-unit quantities, actual unit costs, delivery date and supplier packing-slip/delivery reference, then explicitly review before posting. Actual costs differing from order costs require a separate acknowledgment. The original order price remains unchanged; each receipt retains its actual price. The receipt date cannot be in the future or precede the location's recorded opening baseline.

Record and review the location opening balance before receiving, including an explicit zero if no stock was present. An unknown opening cannot be silently treated as zero. Inactive catalog items or suppliers must be reactivated before receiving. Receipt quantities cannot exceed outstanding order quantities.

A delivery reference is unique for the supplier across orders in the practice. Repeated posting with the same request key returns the original result; a different request cannot reuse an already recorded delivery reference. Use a distinct, traceable reference for each delivery, adding a documented date/carton subreference when the supplier's identifiers repeat. One receipt covers one purchase order; split-order delivery grouping is outside this phase.

Posting is atomic across selected lines: if one line is invalid, no part of the delivery is recorded. Each immutable receipt line creates exactly one linked stock movement in the same transaction. Database checks reject receipt lines without movements, duplicate movement links and overreceiving. Shared inventory locking serializes competing receipts, source edits and opening posts. Stale order versions, supplier/catalog changes or changed stock require a fresh review while preserving the local draft.

## Quantities and order lifecycle

The item stock view separates **Ordered**, **Received**, **On order**, and the recorded **on-hand** ledger quantity. Ordered counts cumulative activated order terms, including later cancelled/closed remainders. Received counts immutable delivered quantities. On order includes only outstanding remainders on open orders. On hand derives from opening and receipt movements; ordering or cancelling never adds physical stock. No dispensing reservation or automatic availability promise is inferred.

Order states are DRAFT, OPEN, RECEIVED, CANCELLED and CLOSED. The final delivery automatically marks a fully received order RECEIVED. Cancel an unreceived draft/open order while preserving its terms/history. A partially received order can close its unreceived remainder after explicit acknowledgment; received stock and receipts remain unchanged and the closed remainder is no longer on order. Received or closed orders cannot accept more deliveries. There is no receipt deletion, silent reversal or supplier payment in 9B. [9C stock operations](stock-operations.md) adds ledger adjustments, damage, counts, transfers and supplier returns without rewriting original receipt quantities/costs or generating supplier credits.

Suppliers, order lists, receipt history and purchasing change history paginate independently. Original receipt and order terms remain available after catalog or supplier description changes. Staff-facing inventory history receives only operational receipt provenance and quantities, not private unit costs or review reasons.

## Boundaries

New records use practice row isolation and explicitly deny portal access. All management reads/writes revalidate active administrator membership and request origin. Versioned requests and immutable events retain actors, reasons and source evidence. Inventory, clinical tasks, patient visits and billing balances remain separate. Stock receipts do not charge a patient, create an accounting payment, send an external message or place a live supplier order.

[9C counts, adjustments and transfers](stock-operations.md) is implemented. [9D replenishment and inventory reporting](inventory-reporting.md), including lots/expiry and reviewed CSV counts, is also implemented; valuation/accounting follows 11D, prescription-bound reservations follow 13D, and live supplier/lab connections remain in the later integration phases.
