# Persistent problems and chart summary — Phase 12A

## Clinical workflow

Open a patient chart's **Problems** tab. The clinical summary beside the records shows up to five active problems, laterality, confirmed/suspected state, source encounter links and list-review status. It links the latest signed visit and retains the existing patient-history context. Remaining active entries are available in Problems. Empty entries are distinct from a clinician's explicit review of no active problems.

Optometrists can add, revise and review problems. Technicians with chart access can read the list and history. Front desk, administrative-only, clock-only and portal access do not gain clinical-problem permissions. Every service operation checks the current active account/membership and role set; database row policies independently restrict clinical reads and optometrist writes within the practice.

A problem can be documented manually or explicitly promoted from a **signed encounter's diagnosis or assessment**. Select the source, read its exact text, then enter the persistent description, laterality, status and verification. Labels, diagnostic codes, laterality and clinical interpretations are never inferred. Codes are optional and retained as entered; no coding-system validation or billing classification is claimed. The picker offers the latest 100 signed encounters. Existing origins outside that picker remain linked and preserved.

Each problem supports active, inactive, resolved and entered-in-error states; right/left/both eyes, not applicable or unknown laterality; confirmed or suspected verification; optional onset/resolution dates; notes and an attributed reason. Unknown dates remain unknown. Resolution dates require resolved status, cannot precede a known onset or be future clinic dates. Supporting review encounters must be signed and belong to the same patient. Original source identity/text remain fixed when later revisions change the description, code, laterality or status.

## Revisions and review

Revisions append a new version; no original problem, note or signed encounter is overwritten. The collapsed history displays prior clinical values, author, timestamp, reason and supporting encounter. Original promoted text remains available alongside its source link. An erroneous problem is marked **entered in error** and retained. That terminal entry cannot be reactivated; document a new problem if necessary. Resolved or inactive entries may be reactivated through an attributed revision.

Exact duplicate active labels or nonempty codes for the same laterality are blocked. Different laterality is not silently merged; broader clinical equivalence remains a clinician's judgement. Repeated operation keys return the original result; altered retries are rejected. Competing edits serialize per patient, and a stale version preserves the browser draft with a reload/review instruction. Unsaved edits remain protected across chart tabs and navigation.

**Record problem-list review** records reconciliation of the current list, or an explicit **no active problems** outcome when none remain active. It does not clear past problems. A subsequent problem revision invalidates that review's current-list fingerprint and displays a fresh review requirement. The UI shows the latest 20 review records; complete retained review history is included in record export.

## Chart evidence and export

Patient Activity classifies problem changes, list reviews and access separately. Problem changes show field differences; the chart's latest-recorded-change stamp includes them. The full problem panel carries revision-level attribution and source evidence. 12A introduced record schema 6; the current patient record ZIP (schema 7 since 12B) includes `persistentProblems` in `record.json`, with current entries, complete revision/review history and original source snapshots. Original signed PDFs, diagnoses, encounter findings, medication history and existing narrative history remain unchanged.

Migrations 47–48 add immutable revisions, reviews and retry operations with patient/encounter foreign keys, clinical role/portal policies, sequential revision guards, duplicate/date/status checks and exact signed-text/source-version validation. Source encounters and supporting review encounters cannot cross patient or practice boundaries. All mutation timestamps use explicit UTC; clinical dates are reviewed against the practice timezone.

The source has explicit bounds of 500 persistent entries, 5,000 revisions, 100 recent signed encounters for selection and 20 reviews shown in the UI. Writes stop before exceeding the entry/revision limits. Complete review export is bounded at 5,000 records and fails rather than silently truncating history. Source backfill, automatic diagnosis promotion, medication reconciliation, care-plan task creation and measurement interpretation are not part of 12A.

**12A, [12B medication reconciliation/care plans](medications-care.md) and [12C measurement trends](measurement-trends.md) are complete. Next: 13A prescription correction safeguards.** Production readiness, hardware, external services and controlled pilots remain in their later phases. This remains a synthetic-data application.
