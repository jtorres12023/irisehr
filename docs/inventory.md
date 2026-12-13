# Inventory catalog and stock ledger · Phase 9A

Open **Inventory** in the sidebar. Search by SKU, item name, manufacturer, model or variant, and filter by category, tracked location or inactive status. Administrators manage the catalog and opening balances. Front desk, technicians and optometrists have read access unless they also have the administrator role. Staffing job functions do not grant inventory management permission.

## Catalog and stock units

Categories are Frames, Contact lenses, Supplies and Other. Each item has a practice-unique SKU, name, explicit stock unit, optional manufacturer/model/variant, operational notes and active status. SKUs normalize to uppercase and remain reserved even when an item is inactive. Use a distinct SKU for each colour, frame size or lens-parameter variant that needs separate stock.

The stock unit describes what is counted: for example, `frame`, `box of 6 lenses`, `bottle` or `pack of 10`. Quantities are whole counts of that stock unit. Three boxes of six lenses are recorded as **3 boxes**, not 18 lenses. Fractional counts, implicit conversions, scientific notation and formatted/comma-separated quantities are rejected. Opening counts range from zero to 1,000,000,000 stock units. Different items' units are never combined into one stock total.

SKU and stock unit can be corrected before any movement. Both become fixed after the first stock movement or activated purchase order, including a zero opening, so existing quantities cannot be reinterpreted. Create a different SKU for a different counted unit. Descriptive fields and active status remain editable with version checks, actor/time and a reason. Posted ledger entries retain their original item and location descriptions.

## Location tracking and opening balances

On an item, add a practice location to track. This creates a location record with an **unrecorded opening**, not zero stock. An administrator then enters the opening count, as-of date and source/reason, and explicitly reviews the item, stock unit and location before posting. The as-of date cannot be in the future in the practice timezone. Recorded time and effective date remain distinct.

An explicit zero opening records a known absence of stock. Until an opening is posted, quantity remains unknown. When some locations are uncounted, the catalog labels any numeric sum as **Known** and separately reports locations needing an opening; it does not present that sum as complete stock. Location-filtered catalog results include only quantities and unknown states from the selected location.

The ledger is the quantity source. There is no editable on-hand balance column. Each opening movement preserves quantity, unit, item/location snapshot, effective date, source/reason and actor/time. [9B purchasing and receiving](purchasing.md) adds immutable receipt movements without replacing openings. Exactly one opening may be posted for each item/location. Unchanged retries return the original result; competing or changed requests cannot post a second opening. A posted opening cannot be overwritten or deleted. [9C stock operations](stock-operations.md) implements attributed correction entries while retaining original movements.

Inactive items retain their locations, ledger and change history. Reactivation is required before adding tracking or posting an opening. Stock tracking cannot be relinked to another item or location. All catalog, stock-location, ledger and history lists paginate independently, while balances use complete movement data beyond displayed pages.

## Permissions and integrity

Mutations verify current membership, administrator permission, request origin, practice scope, versions and unique operation keys. Inventory writes share a practice inventory transaction lock. Posting checks the reviewed catalog and stock versions, active item, location and opening state within that transaction. Database constraints reinforce SKU uniqueness, item/location binding, unit consistency, one opening, version progression and immutable ledger/events. New tables enforce practice row isolation and deny patient-portal reads and writes.

Failed and stale saves retain local drafts. Untouched location/opening forms follow refreshed catalog versions; a form already being edited retains its reviewed source. Shared save/refresh controls prevent sequential actions from using an outdated screen. Item details show distinct catalog and stock update stamps, the original ledger source, and readable before/after catalog history. Inventory contains operational catalog data rather than patient information.

## Following subphases

9A implements manual catalog entry, location setup and opening stock. [Suppliers, purchase orders, partial receipts and unit costs (9B)](purchasing.md) are implemented. [Cycle counts, reasoned adjustments, transfers, damage and supplier returns (9C)](stock-operations.md) are implemented. [Reorder thresholds, lot/expiry tracking, reviewed CSV counts, exports and reconciliation reporting (9D)](inventory-reporting.md) are implemented. Inventory valuation/accounting follows Phase 11D, and prescription-bound reservations/dispensing follow 13D. Live supplier/lab integration and hardware validation remain later roadmap phases. No inventory action charges a patient, submits an order, moves funds or changes a prescription.
