# Adult intake and reconciliation — Phase 15A

Status: Complete for the synthetic adult self-access baseline. Patients open **Previsit intake** from their existing patient portal. Staff open **Patient intake** from Work queues or the patient's record. Registration roles receive contact requests; clinical staff also receive health questionnaires.

## Patient submissions

An active, verified adult portal session is required on every read and submission. The patient submits for themselves and explicitly attests to that. No dependent/proxy workflow is added. Age is checked inside intake transactions and at the database boundary using the clinic date, alongside patient/access/session/version/expiry/identity binding.

Patients can submit a general intake or select an upcoming scheduled/checked-in appointment belonging to their account. Only date/time, provider, location, status and version are exposed for visit selection; raw appointment rows and private scheduling notes remain unavailable to portal sessions. The original visit snapshot is retained with the submission. Rescheduling/cancellation does not rewrite it or automatically update an appointment/readiness flag. Staff see both the original and current visit context before reconciliation.

Two separate forms preserve clinical privacy:

- **Health questionnaire:** reason for visit, allergies, medications, medical/ocular/family history, and eye surgeries/injuries. Each history response explicitly says unsure, none reported or information reported, with original free text. Existing chart history is not prefilled or released to the patient.
- **Contact correction request:** the patient explicitly selects phone and/or email to propose. A blank value is an explicit removal proposal for staff review. Verified names, birth date, guardian/access relationships and identity details cannot be changed through intake.

Submission records a version-1 published form snapshot, original raw answers, reporter, time, optional visit context and durable retry identity. It does not change chart values. After save, the form collapses and the retained submission/review progress is visible.

A patient can submit a correction to the latest submission of the same form and visit. The earlier submission remains immutable and becomes superseded for pending review; its already completed staff/chart actions remain retained. Corrections never undo chart changes. A cancelled/past visit cannot be selected for a new previsit correction; a separate general submission is available instead.

## Staff reconciliation

The inbox supports authorized form type, pending/complete/superseded/history filters, full-name/MRN search, complete counts and 25-row pagination. Pending fields stay pending after deferral. Every submitted field requires an explicit terminal decision before the submission is complete. Superseded originals remain visible but cannot receive new field decisions.

Review one field at a time against the original report and the current chart value. Field links jump to its editor; navigating away with unsaved changes uses the existing unsaved-edit guard. Every decision requires an internal reconciliation note and explicit review confirmation:

- **Accept reconciled value:** staff deliberately edits/approves the actual target value. The normal patient-details or history revision and the intake source link commit atomically.
- **Reviewed / keep current:** records consideration of the report without changing chart values.
- **Reject:** retains the proposal and explanation without changing the chart.
- **Defer:** records the reason while leaving staff review outstanding.

Clinical acceptance follows existing history validation. Suggested narrative merges preserve current text/entries/notes; they do not infer no known allergies, medication discontinuation or verified clinical facts. Structured allergies/family/eye-event history requires deliberate status/entry/note reconciliation. Conflicting entries are not automatically cleared. The reason for visit can be reviewed here, but writing it to an exam uses the normal exam workflow. Intake does not prescribe, change the structured medication/problem/care-plan lists or rewrite signed exams/PDFs.

Contact acceptance requires explicit staff verification of the patient and new contact value. Only the selected phone/email field can change. It increments the existing demographics version, preserving the native portal identity gate: old portal sessions require practice reverification. The intake action does not silently update portal login email, reactivate access or issue another invitation. Staff with portal-management authority can use the existing verified-access workflow separately.

Decisions are retained and terminal for that submitted field; later chart corrections use existing attributed chart editors or another patient submission. There is no silent undo of an accepted value.

## Privacy and attribution

Active practice membership is checked against the server context. Contact reconciliation follows existing patient-details permission; clinical questionnaire reads/reconciliation require existing clinical chart permission. Registration/administrative-only roles cannot see clinical answers, clinical counts, private notes or deep links to questionnaires. Cross-patient/practice and portal-to-staff reconciliation are rejected.

Patients see only their own original submissions and generic pending/reviewed progress. Private staff notes, reconciled chart values, reviewer identities and unreleased clinical chart content are excluded. This is not clinical document publication or a clinical messaging channel; those remain 15B/15C.

Patient submissions create a fixed-shape audit through a narrowly scoped database trigger. The restrictive portal policy on the general staff audit table is preserved. Staff decisions and underlying chart revisions are separately attributed and linked. Read access does not advance clinical last-change stamps. Patient Activity links to submissions/reconciliation; accepted changes also retain the existing details/history before/after evidence.

Patient locks and matching versions/source fingerprints reject stale chart, visit, correction or competing reviews. Failures keep entered drafts. Unchanged patient/staff retries replay the original result, while changed retry contents are rejected. If review evidence insertion fails, its native chart revision rolls back too. Immutable rows and database guards enforce original proposal, unresolved field, current values and exact attributed native revision links.

## Delivery and bounds

Additive migrations **69–70** introduce immutable intake submissions/reviews, adult/current-session policies, safe appointment/review-status projections, scoped audit insertion and current-value/revision guards without resetting records. The existing details/history services expose transaction helpers; their public behavior is preserved.

Record schema 7 adds `intake` schema 1 with original submissions/form/visit snapshots and full attributed reconciliation evidence in the existing repeatable-read clinical export. Registration roles retain their existing clinical-export restriction.

Limits reject oversized evidence instead of returning partial history/counts: 100 upcoming visit choices; 1,000 patient submissions; 1,000 reviews per selected submission; 10,000 portal review-status/export records; and 2,000 submissions/10,000 reviews per inbox capture. Patient and staff original-history views are complete within these limits; larger datasets require a later paging/scaling pass. No automatic task, appointment, notification, outside transmission, new physical device or controlled pilot is introduced.

See [verification](verification.md). **15A, [15B clinical document release and consent](clinical-release-consent.md), and [15C clinical conversations](clinical-conversations.md) are complete. Next scheduled main phase: 16B availability and patient requests.** Dependent/proxy access remains a separate deferred 15D project.
