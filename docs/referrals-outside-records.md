# Referrals and outside records — Phase 14C

Status: Complete for the synthetic manual coordination baseline. Open **Referrals & outside records** from the Results & follow-through inbox, the patient's Orders & results chart tab, or **New referral** from an exam. It reuses [14A result association](clinical-orders.md) and [14B acknowledgment/follow-through](order-follow-through.md).

## Create and route a referral

Administrators add a local **Referral / outside consultation** definition to the existing order catalog. Referral definitions are separate from internal/external test definitions; generic test ordering cannot create an untracked referral order. Existing catalog versions and old order snapshots are preserved.

Optometrists create referrals. Choose the catalog definition, patient/exam context, eye, priority, purpose, expected outside-response date and requested records. Record the destination organization/clinician, specialty and available address/phone/fax. Creation atomically records an original clinical order, immutable referral destination/request and attributed creation evidence. It sends nothing and creates no response, packet or acknowledgment.

The destination and original purpose cannot be silently edited after creation. Cancel through the linked clinical order and create a new referral for a destination/request correction. Existing signed exam PDFs, prescription evidence, clinical lists, billing and inventory remain unchanged. A priority label does not arrange urgent handling; staff arrange that separately.

## Prepare a manual packet

Select **Prepare a manual outgoing packet** and choose every attachment explicitly. A cover and JSON manifest are always included. Optional attachments are limited to clean clinical documents from this patient and original signed exam PDFs from this patient. Insurance documents, quarantined/rejected files, drafts, foreign files and wrong-patient files cannot be selected. Incoming documents continue to use the existing upload/quarantine/scanning workflow.

A selected signed exam includes its retained addenda as companion JSON and a readable companion PDF when addenda exist. The original signed PDF bytes are copied exactly. Full Unicode remains in JSON; existing print-helper character substitutions remain visible in PDFs. Later addenda invalidate an earlier packet, and addendum insertion shares the patient lock used for packet source capture.

The cover identifies the patient, requesting clinician, original destination, purpose, requested records and included attachments. It is clearly marked as manually prepared, synthetic and not transmitted. The packet contains only the selected documents/exams and their addenda, not an automatic full chart or financial export.

Preparation stores an immutable ZIP, manifest, source fingerprint and SHA-256, paired atomically with a preparation event. Downloads verify stored byte integrity, current patient identity and the current selected source metadata/status/integrity. A patient correction, rejected/renamed/changed file, new addendum or cancellation requires another packet before distribution. Older packet metadata remains retained; packets with unavailable/currently invalid sources cannot be downloaded for redistribution. Packets prepared before addenda support remain valid only when their selected exams have no addenda.

Preparation and download do not record dispatch, destination receipt, appointment booking or patient communication.

## Record actual dispatch

After a manual handoff occurred, record its method, staff-reported occurrence time, actual recipient/contact, reference/evidence and explicit confirmation. The time input is labeled **UTC**; event recording time and actor are retained separately. Future times are rejected.

Dispatch must reference this referral's latest prepared packet with current selected sources. The application does not fax, email, mail or call anyone, and confirmation of manual dispatch does not assert destination acceptance or receipt. Missing outside responses remain visible as **Awaiting outside response**.

Clinicians can mark dispatch evidence entered in error. The original recipient/time/reference stays visible and the corrected dispatch no longer counts as current handoff evidence. Nothing retracts a real outside transmission automatically.

## Receive and review outside records

**Record outside response and review** opens the exact originating clinical order. Optometrists/technicians enter manual response text and/or link a verified clean clinical document through the existing result workflow. There is no cross-patient association or automatic interpretation. Unsolicited/late outside records can be recorded without inventing prior dispatch evidence.

Response receipt, clinician acknowledgment, patient communication, clinical tasks and referral closure remain separate. Clinicians review the current receipts, explicitly indicate whether all expected results are included, decide whether patient communication is required, and manage ownership/dates/tasks through 14B. Partial results keep the outside-response obligation open. Required communication and incomplete/cancelled clinical tasks prevent completion.

## Explicit closure and reopening

Even when clinical follow-through is complete, the referral stays **Ready for clinician closure** until an optometrist records its closure explanation. Completion requires current response acknowledgment and required follow-through. Missing/unobtainable responses instead need an explicit current clinician exception in 14B and an explained exception closure; no result, review or communication is fabricated.

New/corrected responses, changed source evidence or reopened clinical work invalidate an earlier closure. It remains historical, and the referral returns to the appropriate outstanding stage. Clinicians can also explicitly reopen referral tracking without rewriting the earlier closure; reopen clinical review separately when needed. Cancellation through the original order is terminal and retains all evidence.

The referral inbox supports team/mine/unassigned owner scopes, name/MRN/destination/specialty search, stage filters, overdue-only, complete counts and 25-row pagination. It uses current clinical ownership and due dates; inactive owners become unassigned. Outstanding referral closure remains overdue when its date passes even if the clinical follow-through stage is already complete. Urgent work sorts first, then overdue/earliest due work. Closed/cancelled history remains accessible through filters.

## Access, evidence and limits

Actual active clinical membership is required. Optometrists create, close/reopen referrals and correct dispatch evidence; technicians may prepare packets, record manual dispatch and receive responses. Front desk, administrative-only and portal sessions cannot access these clinical details. Patient/order/exam/document/packet relationships are checked in services and database guards.

Patient locks, exact source fingerprints and ordered event versions prevent competing/stale actions from applying. Failed actions retain drafts. Unchanged actor-scoped retries replay the original result; changed payloads are rejected. Referral creation rolls back its original order if evidence insertion fails. New referral evidence also invalidates older original-order action reviews, including cancellation drafts.

Patient Activity includes attributed referral changes, reasons and source links. Reads/downloads create access audits without advancing clinical change stamps. Record schema 7 adds `referrals` schema 1 with original referrals, events and packet manifests/source hashes. Packet binary data is retained separately in protected storage and retrieved through the guarded download route; the general patient record does not embed ZIP bytes or bypass current source eligibility. The linked `clinicalOrders` export captures response/review/follow-through/task evidence in the same repeatable-read patient snapshot.

Additive migrations **65–68** introduce referral/packet/event tables, catalog kind support, atomic pairing, immutability, dispatch-source and closure guards, and addendum coordination. Existing records are not reset.

Bounds reject oversized evidence rather than truncate: 2,000 referrals/10,000 referral events in the inbox; 1,000 events/packets per selected referral; 1,000 referrals/5,000 events/1,000 packet manifests per patient export; selectors of 1,000 clean clinical documents and 100 signed exams; at most 10 selected documents, 5 selected exams and 100 addenda per selected exam; and a 25 MB uncompressed packet including cover/manifest/companions. Larger practices need a later paging/scaling pass. Previous 14A/14B bounds also apply.

See [verification](verification.md). **14C completes Phase 14's scheduled baseline. [15A adult intake and reconciliation](adult-intake.md) is complete; next: 15B clinical document release and consent.** Live transport, vendor/device adapters, operational readiness and controlled pilots remain later phases.
