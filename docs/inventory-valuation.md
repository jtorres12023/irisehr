# Inventory valuation and cost reporting · Phase 11D

Administrators open **Inventory → Valuation & costs** or **Accounting → Inventory valuation**. The module calculates source-backed inventory carrying costs, preserves reviewed cost inputs and saves immutable valuation captures. It is separate from monetary journal posting and the operational effective-date stock report.

## Fixed FIFO policy

Adopt **FIFO_RECORDED_V1** with an explicit review and reason. The adopted method is immutable; this release does not switch costing methods. Costs use whole catalog stock units and integer USD cents. Do not enter a movement total in a per-unit cost field. Different stock units are never combined in an aggregate quantity.

Each item/location consumes its oldest recorded cost layers first. Canonical recording timestamp and identifier determine order; groups remain complete across clinic-midnight boundaries. Receipts and stock operations use their parent recording timestamp; openings use the movement timestamp. Operational effective dates do not retroactively reorder FIFO history. This policy is independent of physical lot assignment: a lot selection does not establish a receipt-specific acquisition cost.

- Receipts use immutable received quantity and unit cost. Zero received cost is an explicit known value, not missing cost.
- Positive opening, count and adjustment movements accept reviewed unit-cost evidence. Each correction appends a version with actor, time and reason. Original inputs remain in capture exports and audit history.
- Missing opening quantities and acquisition costs remain unknown. Known cost subtotals exclude unpriced quantities; complete value remains unavailable while quantities, costs or sequence evidence are incomplete.
- Damage, negative adjustments/count differences and supplier returns consume FIFO costs. A physical supplier return removes carrying cost; it does not establish a supplier credit or refund.
- Transfers move the consumed cost layers in an equal item/location pair, retaining their cost-source references without creating cost.
- A reversal of a decrement restores its original consumed costs. Reversing an incoming adjustment/transfer removes its actual original incoming layers. If those layers have already been consumed or moved elsewhere, the engine reports a cost-sequence exception and keeps the affected complete value unavailable. It does not substitute a later purchase price. A fresh calculation may resolve cost-input gaps, but unsupported sequence issues require source review.

Patient dispensing and remake workflows are supplied by [13D](optical-dispensing.md), with reviewed FIFO delivery/stock-return cost sources in Accounting. This report supplies their cost evidence; it does not infer nonstock lab expenses, landed costs, supplier-credit accounting, payroll or external accounting connections. No source quantity, purchase term, patient invoice or journal is changed by adopting policy, recording cost evidence or saving a capture.

## Reports and reconciliation

Choose an inclusive range of 1–366 clinic days ending no later than today. Every calculation includes the bounded history preceding the interval. Stock is included when it existed by the cutoff. Current item/location labels and the latest reviewed cost versions are captured; later input corrections can change a fresh historical calculation, while previous captures stay fixed.

For each stock location, the screen exposes opening quantity, opening known cost, interval quantity/cost change, closing quantity, unpriced quantity and complete versus known cost. With known openings:

**opening quantity + recorded quantity change = closing quantity**.

**opening known cost + known cost change = closing known cost**.

Unknown quantities and costs are retained separately rather than treated as zero. Cost movements include source identifiers, recording dates, signed carrying costs and known-subtotal changes. Source pieces preserve unit cost, quantity, original movement and selected cost-basis/receipt-line identifiers.

The acquisition comparison shows period receipt cost inputs versus existing purchase-receipt journal debits, plus their difference. This is a gross acquisition-input comparison, not a carrying-value-to-general-ledger reconciliation. Existing acquisition clearing journals remain unchanged; losses, opening costs, supplier credits and FIFO valuation are not automatically posted. Reconciliation warnings explicitly distinguish this separate valuation evidence from unavailable monetary journal adapters.

Search filters the visible stock table; headline totals and captures cover the practice at cutoff. Stock rows, movements, reviewed-cost candidates and saved capture history paginate independently in groups of 20.

## Reviewed inputs and captures

Cost entry requires a current administrator, adopted policy, eligible positive source, exact source version, reviewed fingerprint, reason and explicit acknowledgement. Inventory and accounting changes serialize in the established lock order. A source, cost or journal change since review requires fresh evidence; invalid inputs retain their draft and review fields. Identical unchanged requests return the original result, and competing versions cannot both commit. Financial-period guards protect both movement and canonical operation recording instants; a closed source period must be reopened before its cost inputs change.

A fresh capture review shows totals and retained exceptions. Saving an incomplete valuation is allowed and does not certify its missing costs, close a period or post a journal. A saved capture freezes schema, method, practice/timezone, dates, source fingerprint, stock totals, movement cost pieces, all replay source inputs, cost-version history, acquisition comparison and exceptions. Its exports do not recompute current source data. Viewing a saved capture also avoids reloading live valuation history, so later growth or new source problems do not invalidate access to old evidence.

Six formula-safe CSV exports are available from a saved capture:

- **Summary:** totals, incomplete-value status, acquisition controls and explicit COGS source availability status (older frozen captures retain their original status).
- **Stocks:** opening/activity/closing quantity and known-cost equations; unknown quantities and nullable complete values.
- **Movements:** period cost effects and preserved FIFO cost pieces.
- **Sources:** the full replay input history, including opening sources before the interval, canonical groups, quantities, selected costs and reversal references.
- **Exceptions:** preserved missing-cost, missing-opening and sequence issues.
- **Cost inputs:** immutable reviewed input versions, actors, dates and reasons.

Exports retain capture/practice/method/date/timezone/fingerprint metadata, recheck current access, are audited and use private/no-store responses. Repeated exports remain byte-stable after later costs or stock activity. They contain administrator-only acquisition evidence and are not included in ordinary operational stock exports.

## Storage and boundaries

Additive migrations 35 and 36 introduce `InventoryCostPolicy`, append-only `InventoryCostBasis` and `InventoryValuationCapture`, with administrator/tenant/portal policies, immutable storage, eligible-source/version checks, adopted-policy requirements, closed-period guards and capture-metadata checks. Existing accounting-operation records preserve reviewed write history. No database reset or financial source rewrite is used.

The prototype bounds each source/evidence family to 5,000 records and exact amounts to the existing accounting limit. Oversized/unsafe evidence fails rather than silently truncating a valuation. USD unit costs support 0 through 21,474,836.47; aggregate values must fit the stricter existing exact-cent total bounds. A larger-history adapter is needed for larger practices. Method changes, tax/financial policy acceptance and production use remain later readiness work.

**Phase 11D is complete for the available stock workflows.** [13D](optical-dispensing.md) adds dispensing/remake workflows and reviewed FIFO delivery/restocked-return cost posting; general monetary valuation posting remains a separate accounting extension. [8.2A employee time clock](time-clock.md) is implemented. [8.2B1 reviewed worked time](reviewed-timesheets.md) is implemented. Phases 12 and 13 are complete for their scheduled baselines. Next is **14A orders and manual result association**. Hardware, live services and controlled pilots retain their later positions.
