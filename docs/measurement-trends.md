# Longitudinal measurements — Phase 12C

## Review source-linked measurements

Open a patient's **Measurements** chart tab. The view loads on demand, preserving edits in other chart tabs. Choose the measurement and eye; expand **More comparison filters** for stage, recorded method/source and date limits. Signed evidence is shown by default. **Include provisional draft measurements** is an explicit choice and never merges draft and signed comparison groups.

The registry covers exam IOP, manifest sphere/cylinder/axis/add, flat/steep K, distance/near acuity and reviewed refraction sphere/cylinder/axis/add/K/acuity. Objective/autorefraction, reviewed subjective, existing-glasses/lensometry and exam-entry stages remain distinct. Refraction acuity has its own “as recorded” metric because its source does not establish a distance-versus-near testing context. Unaccepted instrument inbox messages do not enter the history.

For signed encounters, the source is the **measurement/refraction evidence retained at signing**. Current database rows or live findings do not replace that frozen history. A legacy signed finding can be displayed when its saved measurement row is absent, but units/method/time are not invented, so it remains unavailable for numeric comparison. A missing snapshot, ambiguous duplicate source rows or unsupported refraction format is explicit. Recognizable original scalar text from unsupported refraction evidence remains visible without assumed units or numeric eligibility. Open the linked encounter to inspect the original evidence and any addenda; addenda do not silently overwrite measurement values.

Each observation retains original value/unit, eye, stage, method/source, cylinder convention, measurement time, review time, visit creation time, signing time, author/reviewer evidence, source record/message IDs and original source-local time/timezone when recorded. Exact timestamp conflicts in retained refraction evidence disable numeric comparison. Unknown measurement time is not filled with visit or review time.

## Plot and comparison rules

The responsive point plot shows **one compatible metadata group at a time**. Points link to their original encounters and all observations remain available in the source table. There are no connecting/fitted lines, interpolated gaps, reference ranges, forecast values, clinical interpretations or automatic follow-up recommendations. Axes fit the selected data, so review their labeled scale rather than comparing apparent slope between different groups. Overlapping points remain separate source-table rows.

Select two rows to calculate second-selected minus first-selected value. Numeric eligibility requires a plain finite value within supported plotting precision, a known measurement time, supported recorded units, recorded method/source and matching eye/stage/unit/method/convention/signed-or-draft group. Actual zero remains zero; missing, unknown, not assessed, qualitative and invalid values are distinct and never replaced with zero. Matching metadata does not establish equivalent testing conditions. Method spelling, case and source metadata differences remain separate; device connection/model/adapter metadata are retained where supplied.

No unit conversions or plus/minus cylinder transpositions occur. Sphere/cylinder without a declared convention remain unavailable for comparison. Circular axis values are table-only: the view does not subtract or interpolate angles. Snellen, near notation and textual acuity remain qualitative. Structured decimal and logMAR refraction acuity may be plotted within their own recorded units, with no cross-notation conversion. Plot numbers/differences are display calculations; original source text remains authoritative.

Date filters explicitly use either measured time or visit creation date in the practice timezone. A bounded measured-time filter excludes unknown measurement times. Table ordering uses measured time when available and visit creation only as a display-order fallback for undated observations; that fallback never becomes a measured timestamp or plotted point.

## Export and refresh

The table paginates at 20 observations. **Export filtered measurement CSV** includes every matching source row, not just the visible page. CSV strings are quoted and protected against spreadsheet formula interpretation. It retains original text, numeric plotting value, units, availability/comparison reasons, timestamps, source identifiers, encounter versions and comparison-group/data fingerprints. `raw_value` is authoritative; `numeric_value` supports display and is not a converted clinical value.

The CSV link includes the viewed dataset fingerprint. If sources have changed—even a draft elsewhere in the loaded history—the export returns a conflict and requests **Refresh measurement sources**. JSON/API reads return the complete bounded dataset for the client-side filters; CSV applies the selected filters on the server. Refresh clears selected comparison rows, while filter values and the secondary-filter panel state remain local to the open view. Leaving this on-demand tab resets its view to the safe signed-only default on reopening.

The existing patient-record ZIP additionally contains `measurement-observations.json`, with dataset schema/definition version 1. It is derived from the same captured encounter rows used by that bundle, including clearly marked provisional drafts. Existing `record.json` remains schema 7; signed PDFs and original measurement/refraction records are unchanged. The new evidence is derived rather than a new clinical measurement or amendment.

## Access and limits

Optometrists and technicians with current chart access can read/export trends. Administrative-only, front desk, timekeeping-only and portal access do not gain clinical permissions. Patient/practice/current-membership checks precede source reads. Trend viewing/CSV export is audited as access and does not change the chart's latest-clinical-change stamp. Record-bundle export retains its existing export audit.

No database migration is needed: this is a read-only projection of existing clinical sources. Explicit bounds are 500 encounters, 10,000 live draft measurement rows, 5,000 live reviewed draft refractions, 1,000 retained measurement/refraction rows per encounter, 25,000 derived observations and 25 MiB per dataset. Oversized evidence fails rather than presenting a truncated longitudinal record. Historical-author IDs are retained when an attributed name was not captured; signing or review attribution is not silently substituted for a different measurement author.

**12C completes Phase 12. Next: 13A prescription correction safeguards.** Richer test protocols, new measurement types, live device validation, clinical production readiness and controlled pilots retain their later roadmap positions. This remains a synthetic-data application.
