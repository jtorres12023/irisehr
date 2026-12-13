# Clinical document release and consent (15B)

Implemented December 2, 2026, for the synthetic local application. Adult self-service access extends the existing portal. Dependent/proxy authorization, clinical conversations, live transport, hardware validation and controlled pilots remain separate later work.

## Staff workflow

Open **Patient chart → Orders & results → Portal documents & consent**, or `/patients/[id]/clinical-portal`.

- Choose a signed visit and read its original exam and addenda. Write a curated patient-facing summary, plan and follow-up. Chart findings, private assessments and signed exam PDFs are never copied automatically into the portal.
- Alternatively select a current issued spectacle/contact-lens prescription. The preview uses immutable issued patient, practice, clinician, parameters, instructions and expiration evidence; private exam/fitting/correction metadata is excluded.
- Preview the exact patient-facing fields, enter a private publication reason, explicitly approve, then publish. Changes to fields or reason clear the preview/approval. An optometrist must approve publication or withdrawal; clinical technicians may inspect sources/history and review consent responses. Front-desk and administrative-only roles cannot read clinical publication pages, responses or the review queue.
- Withdrawal stops future portal visibility/downloads and preserves the original approval, copy and reason. Downloaded copies cannot be recalled. Withdraw a previous copy before explicitly publishing a replacement for the same source.
- A summary becomes unavailable if its signed source/addenda or patient details change. A prescription copy becomes unavailable after void/replacement, inclusive clinic-date expiration, or patient-details changes. Existing approved PDFs are not silently rewritten. Re-review the current source and publish a new copy after withdrawal.

Publication/download does not create paper prescription delivery, signed acknowledgment, a consent acceptance, an appointment, a notification or an external transmission. Existing prescription handoff and correction workflows retain their independent evidence.

## Consent forms and patient decisions

Administrators use **Practice settings → Clinical consent forms** (`/settings/consent-forms`) to create clinic-authored forms with stable codes, purpose and exact wording. Each save creates a new immutable version; unchecking availability retires the new version. There is no seeded legal template or automatic legal sufficiency assertion.

Adults use **Portal → Documents & consent** (`/portal/clinical`) to read current form wording and explicitly accept or decline. The original exact version, full text, patient self-attestation, identity/session binding and decision are retained. New form versions do not inherit earlier acceptance. An adult can withdraw their latest acceptance of that exact version, including a retired version. A later response preserves earlier decisions rather than editing them.

Clinical staff use `/clinical-consents` (also linked from Patient intake) for pending/follow-up decisions and patient/MRN search, or review the patient's full response history. **Reviewed** and **Follow-up needed** record separate attributed staff evidence. Neither changes the patient's decision. Patients receive generic pending/reviewed status; private staff notes and reviewer identities are excluded. There is no automatic task or patient contact.

## Protection and provenance

Every clinical download rechecks the verified current adult owner/session, practice/patient, publication event, withdrawal state, source validity and stored PDF hash. Responses recheck current exact form/version and previous response. Disabled/reset access and demographic reverification remain enforced. Raw clinical publication, consent forms, responses and reviews remain unreadable to portal sessions; narrowly scoped database projections supply allowlisted fields. Generic staff document and billing statement/receipt routes retain their existing scope.

Patient locks serialize source/addendum changes, prescription correction, publication/withdrawal, responses and downloads. Nonces replay unchanged operations and reject changed payloads. Immutable database rows, version guards, source checks, fixed-shape patient audit insertion and atomic publication/event pairing protect preserved evidence. No new permission grants clinical access to registration/administrative-only users.

Patient Activity links publications, withdrawals and patient decisions to this workspace; consent staff review is classified as review. Read/preview access does not advance the chart's last-change stamp. Download and portal-view evidence is retained in PortalEvent.

Clinical record schema 7 adds `clinicalPortal` schema 1 in the existing repeatable-read capture: approved snapshots/source evidence/hashes, publication events, exact consent responses, staff reviews and clinical portal events. The same capture includes original published PDF bytes, exported under `clinical-portal/[id].pdf` with hash verification, including withdrawn historical copies. Private staff evidence remains a staff-authorized export.

## Local bounds and validation

Complete-evidence bounds reject oversized histories instead of silently truncating: 100 signed visits and 100 issued prescriptions in source selection; 100 addenda per summary source; 1,000 patient publications (2 MB per PDF); 2,000 patient consent responses; 10,000 patient consent reviews/clinical portal events; 2,000 form-version records; 500 active portal forms; 2,000 latest responses in the practice review queue; 25 MB of published PDFs per export, checked before loading bytes. Larger datasets require a later paging/scaling pass. Dates use clinic timezone for prescription expiration; stored timestamps are UTC. Existing PDF text rendering substitutes unsupported Unicode visibly; original Unicode remains in snapshots and HTML.

See [verification](verification.md). [15C clinical conversations](clinical-conversations.md) is complete. Next scheduled main phase: **16B availability and patient requests**. Adult-only completion does not imply dependent/proxy support; 15D remains deferred.
