# Inventory and staff operations reporting · Phase 10C

Open **Reports** and choose **Schedule operations**, **Stock & purchasing**, **Workload** or **Staff coverage**. These presets select permitted measures and clear incompatible filters. Staff coverage is administrator-only; stock quantities and operational tasks are available to staff without disclosing purchase costs or clinical backlog. Select up to 16 measures, review definitions/date boundaries and save a private snapshot. Reports use synthetic local data.

## Schedule operations

- **Configured bookable time** is unique provider time in explicit provider/location working windows, minus active provider-wide blocks. Across locations, overlapping windows count a provider minute once.
- **Reserved bookable time** is unique noncancelled, non-no-show appointment time intersecting that availability. Double bookings do not inflate time. Minutes outside configured availability are disclosed separately, not added to the numerator.
- **Appointment utilization** divides reserved minutes by bookable minutes. Stored values are integer basis points (1,250 = 12.5%); numerator and denominator remain available in cards, sources and CSV. Source contributions are minutes, not percentages.
- **No-shows in period** counts current NO_SHOW records starting in the interval. It is independent of hours configuration and is not a no-show rate.

These calculations apply **current hours, blocks and appointment state** to the selected clinic dates. They do not reconstruct historical configuration or completed care. Only provider/location pairs represented by explicit hours, matching appointments, or an explicit provider-plus-location filter are measured; entirely unconfigured pairs with no appointments cannot be inferred. Missing explicit hours for a represented pair makes capacity/utilization unavailable. Demo scheduling fallback hours are not a measured denominator. Explicit empty hours mean known zero capacity; zero capacity has no utilization percentage. Ambiguous or nonexistent local working-hour boundaries also require review. Blocks and appointment times use elapsed minutes through DST transitions.

## Stock and purchasing

Stock-position measures count tracked **item/location records**, not physical units. Each saved position preserves its stock unit and closing quantity independently. Unlike units and different SKUs are never totaled together.

**Known openings** includes records created before the end-date cutoff with an OPENING movement recorded before cutoff, including known zero and inactive items. Each position preserves its pre-period quantity (when the opening was already known), period movement change and closing quantity. An opening first recorded during the period has an unknown pre-period balance; period change includes that opening. **Missing openings** preserves unknown closing quantities as null, not zero. Stocks created after the cutoff are excluded. Balances use movement **recording time**, unlike the effective-date reconciliation in [9D](inventory-reporting.md). Source stock links and immutable ledger fingerprints allow reconciliation against the physical stock ledger. Current stock version is not presented as a historical cutoff version.

**Recorded gross receipt cost** sums immutable receipt-line quantity × actual unit cost in integer USD cents, by recording time. Sources retain receipt/order/line links, quantity, unit and exact cost. Drafts and unreceived quantities do not contribute. Supplier returns do not rewrite gross receipts or imply a supplier credit.

**Currently outstanding purchase lines** counts issued lines on current OPEN orders with ordered quantity remaining after gross receipts. Remaining quantities and units stay separate per line. This measure is explicitly **current at generation**, independent of the selected date range; it does not claim a historical on-order balance or accounts payable.

Purchase costs and outstanding purchase lines require `inventoryManage` (administrator), independently of billing/report access. Inventory-read results do not load or export purchase costs, vendor contacts or private terms. Receipt cost is an acquisition input, **not inventory valuation or cost of goods sold**. Opening costs remain unknown in these operational reports. [11D](inventory-valuation.md) adds separately reviewed cost inputs and FIFO valuation captures; dispensing cost events depend on their later source workflows.

## Staff operations

**Planned staff duty time** totals elapsed, interval-clipped noncancelled direct or published coverage assignments. Draft rosters do not count. Sources preserve staff/duty labels and link to the relevant clinic day and location. Overnight shifts are clipped at clinic midnight; overlapping assignments for the same staff member require correction instead of double counting. Breaks, leave and availability conflicts do not rewrite planned duty minutes.

**Uncovered target staff time** reuses the existing coverage engine. For each active duty/location target it multiplies missing people by elapsed minutes, including eligibility, approved leave, unavailable periods and breaks. A two-person deficit lasting 30 minutes is 60 staff minutes. Targets are separate requirements; their deficits are additive. No applicable targets means **unavailable**, not fully covered. Valid configured targets with no deficit produce zero. Ambiguous target times or inactive target duties make the complete total unavailable. Each day's configuration fingerprint is preserved even when no deficit rows exist.

Coverage-gap analysis is limited to **31 inclusive clinic days**. Both measures use current assignment/configuration state applied to the selected dates, not historical roster reconstruction. They require `settings` (administrator). Absence reasons, leave request notes and decision notes never appear in reports or exports. Scheduled duty and coverage are not attendance, approved worked hours, payroll or wages. Those sources remain unavailable until Phase 8.2.

## Task and unsigned chart aging

Operational and clinical task aging are separate permission-gated measures. They count **current OPEN / IN_PROGRESS backlog at generation**, regardless of the selected dates. Buckets are 0–7, 8–30 and 31+ clinic calendar days since creation, with overdue and unassigned subtotals. Overdue means due before the generation clinic day. Task titles, notes and patient names are omitted; links open current authorized work. Location/provider filters are unsupported and rejected. Clinical task aging requires `readChart`; report access or administrator status alone does not grant it.

**Unsigned chart aging at cutoff** uses creation and signing timestamps. Encounters created before cutoff and signed at/after cutoff, or still unsigned, count as unsigned at that cutoff, even when currently signed. Age buckets use the last selected clinic day. Provider is the encounter provider; location comes from the linked appointment, so a location filter excludes unlinked encounters. Source versions describe the record captured at generation, not a reconstructed historical version. No findings or patient names are copied into reports.

## Snapshots, evidence and limits

All measures share the repeatable-read, creator/practice isolation, role revalidation, reviewed dictionary/timezone, immutable capture, same-key retry and audited exports from [10A](reporting.md). Losing permission to any selected measure hides the whole saved report and blocks its exports. Source links show current authorized records; saved evidence stays fixed.

Reports containing 10C measures use snapshot format 3. Formats 1 and 2 and their existing CSV contracts remain supported. Format-3 summary CSV adds unavailable reasons and ratio parts; source CSV adds contribution units, per-item quantities/units, opening/change quantities, age, interval end and reserved/bookable minutes. Null values export as empty cells. Currency remains exact cents with separate decimal values; untrusted text is formula-escaped. Every source row is exported regardless of visible pagination.

Sources are bounded at 5,000 records per metric/family. Schedule sources include hours, blocks, appointments and derived intervals; stock balances include cumulative recorded movements and item/position records; purchasing includes issued order/line/receipt sources; coverage includes each day's configuration/assignment/absence sources plus bounded deficit output. Cumulative history can exceed the cap even for a narrow reporting interval. An oversized, inconsistent or otherwise invalid source rejects the complete capture; no partial result is saved. UI source/history pagination stays independent at 20 records.

Implementation is in `src/lib/reporting/operations-definitions.ts` and `operations.ts`, using the existing report storage. No database migration or source-record rewrite is required. Reports create report/audit evidence only.

Phase **10C is complete**. Phase **10D** remains dependent on recall, result-review and referral workflows; unavailable quality measures stay explicit. [11A account mappings and balanced journal foundation](accounting.md) is also implemented. [11B reconciliation](reconciliation.md) is also implemented. [11C period close and accounting exports](period-close.md) is implemented; [11D inventory valuation](inventory-valuation.md) is implemented; [8.2A employee time clock](time-clock.md) is implemented; [8.2B1 reviewed worked time](reviewed-timesheets.md) is implemented; next is 13A prescription correction safeguards. Optional timekeeping, readiness, hardware, live integrations and controlled pilots retain their later roadmap order.
