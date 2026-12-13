# Replenishment and inventory reporting · Phase 9D

Open **Inventory → Replenishment & reports**. On an item, **Reorder policy, lots & reconciliation** opens that stock location directly. Administrators configure policies, record lot identities/attribution and review count-file imports. Other authorized staff read stock reports, lot history and operational CSV exports. Current practice membership is revalidated; patient portal access remains excluded.

## Reorder guidance

Each item/location has an optional versioned policy: enabled, minimum and target quantities in the catalog stock unit. The target must be at least the minimum. Policies retain the operator, timestamp, reason and immutable before/after history in the item chart. Whole units are required; different stock units are never added together in a global quantity total.

For an active item with a known opening and enabled policy:

- **On hand** sums the complete physical movement ledger, including counts, transfers, damage, returns and reversals.
- **Expired** sums currently assigned lots with an expiry date before the clinic date. Goods remain valid through their recorded expiry day.
- **On order** sums outstanding quantities on activated, open purchase orders. Draft, cancelled and closed remainders do not count.
- **Stock position** is on-hand minus recorded expired quantities plus on-order.
- At or below the minimum, **suggested quantity** is the positive difference between target and position. Above the minimum, the suggestion is zero.

Unknown openings, inactive items and disabled/unconfigured policies do not produce purchase quantities. An explicit zero opening is known stock. Expiring-within-30-days quantities remain separately visible; they are not automatically discarded. Unassigned stock has unknown lot/expiry, so guidance cannot establish that those goods are usable. Suggestions never create, transmit or activate a purchase order. Follow the purchasing link to review any manual order separately.

## Lot identity, expiry and attribution

A lot belongs to a catalog item and preserves its normalized lot code, optional expiry, operational source/reason, actor and recording time. An absent expiry stays unknown. Lot identity metadata is immutable, and codes remain reserved. To correct metadata, release affected attribution to unassigned stock, record a distinct corrected lot and attribute it with an explanation; the original evidence stays available.

Creating a lot adds no physical stock. Receipts and existing openings initially remain unassigned. After verifying packaging/delivery evidence, assign a whole quantity from the location's unassigned bucket to a matching lot. Release attribution to correct a classification; neither action changes on-hand. Lot movements are immutable signed evidence. Quantities reconcile as **assigned lot balances + unassigned = physical on-hand** at each location. Neither an individual lot nor unassigned stock may become negative.

Counts and other stock operations now offer **Stock lot affected**. The default is unassigned. A decrement exceeding that bucket is rejected rather than silently consuming another lot. Positive differences may be attributed to the chosen lot. A transfer moves the chosen lot in an equal pair between locations; a reversal restores the exact original lot attribution. If the original bucket has subsequently been consumed or reattributed, first review and correct that evidence. A total cycle count applies its difference to one selected bucket; it is not a multi-lot count file or automatic lot selection.

The lot report shows current assigned quantities and explicit unknown/expired/soon-expiring dates. Attribution history distinguishes linked physical movements from classification-only changes, with reasons and actors. This provides item/lot/location traceability, not patient dispensing traceability or automatic recall/quarantine enforcement. Prescription-bound dispensing remains 13D.

## Reconciliation reports and exports

Filter by SKU/name, practice location, stock status or expiry concerns. Stock and lot lists paginate independently at 20 records; selected-stock attribution history and count-import review history also paginate independently. Export files contain the complete matching selection, irrespective of the visible page.

Movement date filters use clinic calendar dates and effective movement dates, with inclusive start/end boundaries. The end cannot exceed the current clinic date. Each stock record exposes:

**movements before the interval + signed interval change = closing stock at the end date**.

A closing balance before any recorded opening remains unknown. Current on-hand, on-order, expiry, attribution and reorder suggestions are explicitly current measures and may differ from historical closing stock. Stock source links and individual movements support review. Existing posted movements retain their effective and recording dates; a subsequently recorded backdated opening can change an earlier effective-date report, while original ledger evidence stays preserved. These are operational quantity reports, not a locked accounting-period close or valuation report.

CSV downloads include balances/reconciliation, interval movements and current lots. Operational exports omit private supplier contacts and unit costs. Export actions are audited, are not cached and escape quoted/multiline text and spreadsheet formula prefixes. Only administrators can download blank observed-count templates or access import previews. Catalog creation/bulk legacy migration and supplier-price imports are outside this count-import contract.

## Reviewed CSV cycle counts

Download a count template, enter actual observed whole-unit quantities and optionally the lot ID affected by the difference. Observed fields are deliberately blank. The exact header is:

```csv
stock_id,sku,unit,location_id,observed,lot_id
```

Use UTF-8 CSV with 1–200 data rows and a maximum 100,000 characters/100 KB in the file picker. Preserve the stock ID, SKU, unit and location. SKU comparison accepts catalog-normalized casing; units and locations must match. Each stock record may appear once. Leave lot ID blank for unassigned stock. All rows use the current clinic date at posting; backdated count imports are not supported.

1. Load or paste the CSV and preview it. Previewing changes no stock. The immutable preview preserves the file fingerprint, book quantities, observations, chosen buckets and row-level exceptions.
2. Correct malformed headers/quoting, wrong scopes or units, missing/fractional counts, duplicate stock records, unknown openings and lot-bucket conflicts. Every exception blocks the entire batch; there is no silent partial import.
3. Review all proposed differences, provide a source/reason and acknowledge the quantities. Posting appends every count and its evidence in one database transaction. Its batch reference links each stock operation back to the retained preview.
4. Any inventory-source/date/timezone change since preview requires a new preview. Existing observations remain available. Concurrent batches serialize; a stale one cannot overwrite the first result. Unchanged request retries return the original posting; an already posted preview cannot be posted again under a new key.

**Count import review history** reopens preview-only, exception and posted batches, retaining preparation and posting actors/timestamps. Import history is practice-wide; report stock/location filters do not hide it. A prepared preview may be reviewed by another current administrator.

## Data and verification

The additive twenty-seventh migration adds `InventoryPolicy`, immutable `InventoryLot`/`InventoryLotMovement`, immutable `InventoryCountPreview` and one immutable `InventoryCountCommit` per posted preview. All new tables use practice row isolation and restrictive portal policies. Management uses origin verification, current membership, the shared inventory advisory lock, reviewed source fingerprints and request keys. Existing transaction-level stock operations are reused for atomic CSV counts. Deferred database reconciliation prevents physical decrements from leaving lot balances above on-hand, even when service checks are bypassed. Existing openings, receipts, original purchase terms, clinical records and financial balances remain unchanged.

Tests cover policy boundaries and open orders; expired/unknown/soon-expiring quantities; attribution conservation, over-allocation and release; transfers/reversals with explicit lots; movement reconciliation; CSV exceptions, multi-stock atomicity, stale/competing previews and retries; membership/practice/portal restrictions; immutable/deferred database evidence; safe complete exports and independent pagination. Browser workflows verify manual policies/lots, expiry suggestions, reviewed imports, stale drafts, readonly staff boundaries and mobile overflow.

[10A reporting definitions and access](reporting.md) is implemented, including a recording-activity adapter for the inventory ledger. [10B financial operations reports](financial-reporting.md) is also implemented. Next is **10C: inventory and staff operations reporting**, followed by deeper operations reporting and accounting. Optional timekeeping remains after Phases 9–11. Hardware, live integrations and controlled pilots remain later.
