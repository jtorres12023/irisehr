# Phase 16.1C — optical catalog, stock and purchasing

Implemented December 2, 2026. The new data extends the existing frozen `iris_demo` practice at **http://localhost:3002**. The original app/database at port 3000 remains separate. [16.1D longitudinal patient stories](demo-clinical-stories.md) is also complete. [16.1E connected operations](demo-connected-operations.md) is complete. Next: **16.1F all-surface review and sustainable refresh**.

Counts below describe C before E's retail orders and stock usage. E preserves these sources and records later changes through native workflows and immutable advancement checkpoints.

## Review the catalog

Use the existing doctor or manager account. Open Inventory, Purchasing & receiving, Replenishment & reports, Valuation & costs and Billing → Catalog. Search by family, model, internal SKU or supported variant. Reception can read inventory; catalog management retains the existing admin permission. Melissa Grant (`manager@iris.test`) has admin authority without a clinical role. Existing demo credentials are unchanged.

| Content                   | Loaded                                                                                                                                 |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Contact lenses            | 12 families, 78 retail variants and 24 separate trial variants — 102 items                                                             |
| Frames                    | 30 models across Ray-Ban and Oakley, 60 exact color/eye-size variants                                                                  |
| Generic practice supplies | 18 fictional accessory/consumable items                                                                                                |
| Location tracking         | 360 stock records, one per item at each Meadow clinic                                                                                  |
| Retail assumptions        | 156 initial USD fee rates; trial packs are excluded from retail billing                                                                |
| Purchasing                | Four fictional suppliers; 15 orders: 11 received, one partially received/open, one open awaiting delivery, one draft and one cancelled |
| Receiving                 | 12 deliveries, 359 positive receipt lines; the remaining stock position has a known zero opening and pending quantities                |
| Movements                 | 360 zero openings plus receipts, transfer legs, one count difference, damage and a supplier return — 724 movements                     |
| Replenishment             | 16 starter contact-lens stock policies; healthy, low/zero stock and on-order examples                                                  |
| Lots                      | Two explicitly internal demo lots, four whole-pack allocations and fictional expiry dates                                              |
| Ownership                 | 4,809 new exact row claims, in addition to the preserved 888 foundation claims                                                         |

Retail/trial packs are different items and units. A `box (90 lenses)` is counted as a sealed box, not 90 individually dispensable stock units. A `trial pack (5 lenses)` or single-lens trial pack has its own SKU and unit. There are no fractional movements or implicit pack-to-lens conversions. Frames count one frame per stock unit; supply units are stated explicitly. Internal SKUs use `MV-CL-####`, `MV-FR-####` and `MV-SU-####`, never invented manufacturer barcodes/UPCs/UDIs.

Contact lens families: ACUVUE OASYS 1-Day with HydraLuxe, 1-DAY ACUVUE MOIST; Alcon DAILIES TOTAL1, PRECISION1 and TOTAL30; CooperVision MyDay daily disposable, clariti 1 day sphere, Biofinity and MyDay toric; Bausch + Lomb INFUSE One-Day, Biotrue ONEday and ULTRA Monthly. The curated toric combinations use verified MyDay sphere/cylinder/axis availability; this is not a generated full parameter matrix. No multifocal/add combinations were invented.

## Reference facts versus practice assumptions

The authored file is `demo/optical-catalog.v1.json`. Every real product carries primary-source references, a checked date, US market scope and structured parameters. Item notes and immutable ownership references retain the relevant sources. The source check date is December 2, 2026. These are product identity references, not a live vendor feed or an availability guarantee.

| Primary source                                                                                                                                                                                                                                                          | Imported fact scope                                                                                                                                                           |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [J&J OASYS 1-Day](https://www.jnjvisionpro.com/en-us/products/acuvue-oasys-1-day-hydraluxe/)                                                                                                                                                                            | Selected spherical powers, BC/DIA and 90-pack                                                                                                                                 |
| [J&J 1-DAY MOIST](https://www.jnjvisionpro.com/en-us/products/1-day-acuvue-moist/)                                                                                                                                                                                      | Selected spherical powers, BC/DIA and 90-pack                                                                                                                                 |
| [Alcon DAILIES TOTAL1](https://www.myalcon.com/professional/contact-lenses/daily/dailies-total1/), [PRECISION1](https://www.myalcon.com/professional/contact-lenses/daily/precision1/), [TOTAL30](https://www.myalcon.com/professional/contact-lenses/monthly/total30/) | Selected spherical parameters and verified retail/trial packaging                                                                                                             |
| [CooperVision US reference guide](https://coopervision.com/sites/coopervision.com/files/media-document/coopervision-product-reference-guide-122025.pdf)                                                                                                                 | 2026 guide pages 2–4: selected sphere/toric parameters and trial/retail carton sizes                                                                                          |
| [Bausch + Lomb US parameters](https://ecp.bauschcontactlenses.com/products/parameters/), [historical US packaging reference](https://pi.bausch.com/globalassets/visioncare/enterprise-sales-aid/bnl-loyalty-pricing-program.pdf)                                        | Current spherical parameters; the dated 2025–Jan2026 reference supports 90-/6-pack identities only. No manufacturer price values imported                                     |
| [Ray-Ban 120-piece assortment](https://visionsourceshowcase.luxottica.com/wp-content/uploads/Ray-Ban_N1_Ideal_Assortment_120_Icons_A4_Dec_2024.pdf), linked by the [brand guide](https://visionsourceshowcase.luxottica.com/brands/ray-ban/)                            | December 2024 sheet, optical pages 1–3: exact model, color code/name and eye size only; no claim of current orderability                                                      |
| [Oakley RX assortment](https://visionsourceshowcase.luxottica.com/wp-content/uploads/Oakley-AlwaysAvailable-RX-Jan2026-Digital-1.pdf), linked by the [brand guide](https://visionsourceshowcase.luxottica.com/brands/oakley/)                                           | January 2026 sheet, page 1: selected printed model/color/eye-size variants. Uses the illustrated SKU list rather than inconsistent identifiers in its secondary ranking table |

The frame references do not supply all bridge/temple measurements. Those remain unknown; they were not inferred from another size or color. Printed model prefixes are normalized to RX/OX where the assortment uses leading zeroes; manufacturer identifiers are not repurposed as internal SKUs. No product photos or marketing claims were copied into the app.

All costs, retail amounts, supplier identities, quantities, expiry dates, internal lot codes and generic supply descriptions are **fictional practice assumptions**. Product references do not establish vendor affiliation or current prices. The non-interactive importer account has no working password or clinical role; it attributes import workflows without claiming a real staff member performed them. It does not add an eleventh staff profile or change existing staff permissions.

## Additive load and safeguards

```sh
npm run demo:catalog                 # read-only preview
npm run demo:catalog -- --apply      # atomic extension of the loaded foundation
npm run demo:check
```

The loader requires the exact foundation contract and unchanged owned practice/location dependencies. It creates a separate immutable catalog dataset linked to that foundation; it does not change the B manifest or re-create its people/calendar. The preview identifies the catalog hash, parent dataset, counts and conflicts. Existing conflicting SKUs, fee codes, retail schedule or importer identity block adoption. Changed/missing owned rows block replay, with no overwrite or repair. Timestamped private receipts live under `.local/demo/plans`.

Catalog creation, tracking, openings, purchasing, receiving, stock operations, policies, lots and allocations use the existing validated transaction services. Import and all ownership claims commit together. Exact generated row IDs are captured from the import transaction; deterministic operation keys and the immutable catalog receipt provide repeatability. A failed service or commit constraint rolls everything back. Repeating the completed load creates zero rows and zero claims and never resets credentials, stock or prices.

Every stock position starts with an explicit zero opening; positive acquisition quantities and costs come from actual seeded receipt lines. Transfer, count difference, damage and supplier return flow through the native movement/operation ledgers. Retail fee records are an attributed initial demo price baseline, not invoices, payments or accounting postings. The extension adds no new schema migration.

The fictional opening/delivery dates are relative to the frozen anchor. Actual audit/recording/import timestamps remain real. Stock adjustments use the service's **current clinic date**, rather than bypassing its date-review guard. Canonical opening/receipt/operation recording stamps use actual action times inside the atomic import so recorded FIFO order remains coherent. No application/security clock is overridden. A future-dated inventory baseline is rejected.

## Reconciliation and limits

Verification reconciled all **360 stock/lot balances**, with no negative stock, over-allocation, missing openings, valuation issues or unknown acquisition costs. Native FIFO replay derives the fictional value from receipts and movements. Cost-policy adoption and accounting journal posting remain unconfigured/unposted; calculated stock value does not imply books were closed or reviewed.

All 4,809 extension claims and 888 earlier foundation claims matched their captured fingerprints. Ordinary pre-existing session/audit records remain unclaimed and preserved; they are not inferred to belong to this import. Browser checks use a separate namespaced pack in `iris_e2e` and do not add patients/orders or stock to the demo.

Patient-specific optical reservations, completed spectacle/contact orders and patient returns require clinical prescription stories from D and connected operations in E. They remain deferred to those dependencies; no fake prescription or unsupported hold was inserted to populate a count. Manufacturer purchase APIs, live supplier accounts, scanned product identifiers and physical-device acceptance remain later work. Refresh/environment rotation remains F work; this command never clears a populated environment.
