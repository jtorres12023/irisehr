# Insurance foundation — Phase 1

Phase 1 is a manual insurance-preparation workflow. It makes no payer, VSP/Eyefinity or clearinghouse requests, submits no claims, and calculates no payable patient balance.

## Staff workflow

Open **Insurance preparation** in the navigation for upcoming scheduled/checked-in visits, or open **Manage insurance** from a patient record. Clinical charts also have an Insurance tab linking to the same workspace. Front-desk and administrator users can manage insurance without being granted clinical-chart access; technicians can read insurance but cannot change it.

Coverage records distinguish medical and vision plans, retain payer/plan and string identifiers (including leading zeros), subscriber relationship and identity, optional effective dates, primary/secondary/tertiary order, and archived records. Current means the record is in use; it does not establish active benefits. Overlapping current policies cannot have the same priority within the same coverage type. Medical and vision policies can each be primary. Non-self subscribers require their own name/DOB. The original `Patient.insurance` note is retained separately without being parsed into coverage or verification.

A patient-level insurance choice can be unknown, recorded coverage, self-pay, or no insurance reported. Self-pay/no-insurance are explicit, attributed choices and do not delete policies. Later coverage edits preserve those explicit choices. These are patient-wide choices; per-visit self-pay overrides are outside this iteration.

From an appointment's insurance badge, select the medical/vision coverage to review, the benefit category, and whether authorization is required. The application does not infer the payer route from the clinical reason for the visit. The preparation queue defaults to unresolved work over 14 days; choose All appointments to include recorded self-pay/no-insurance and completed preparation. The list is capped at 500 with an explicit notice to move the window forward.

## Verification and authorization

Manual verification records include the date of service, benefit category, provider, location, externally reported status, external check date, source method/reference, optional benefit amounts, notes and clean supporting-document references. Blank amounts remain unknown; a reported zero remains explicit. Phase 1 accepts USD benefit amounts as decimal strings and does not produce a financial estimate or ledger transaction.

Authorizations record the external number, status, valid dates, benefit categories, provider/location and source evidence. Approved records require number and validity dates. Recording an authorization does not request or change anything at the payer. Re-recording the same authorization number supersedes its previous current record. Explicit replacements and voids preserve originals. Voiding a later replacement does not resurrect older approvals.

Readiness checks the first applicable policy by billing priority for the appointment's selected coverage type. It requires complete member/plan details and an active verification for the exact service date/category/provider/location and current policy and patient-details versions. If flagged as required, an approved authorization must cover the service date/category/provider/location. Secondary coordination remains a staff task. Preparation status is not a coverage, authorization-policy, or payment guarantee. Stale evidence, inability to verify, inactive results, missing details, and expired/voided/superseded authorizations cannot silently clear preparation.

Every mutation compares the patient's insurance workspace version and commits changes and audit evidence atomically. Verification/authorization writes additionally compare the patient-details version visible to the author to prevent a stale page from attesting to a newly changed identity. Policy changes or any demographics revision conservatively require a new review. Server timestamps/actors are separate from the manually entered external check date. Original evidence and policy/status/appointment-requirement revisions are append-only and protected by database triggers.

## Insurance documents and access

Insurance uploads are explicitly classified and linked to the patient's policy, with purposes for card front, card back, benefits, authorization, or other insurance documents. Existing documents default to clinical; they are not automatically reclassified. Classification/association cannot be changed after upload. Composite tenant/patient/policy foreign keys prevent attaching a policy from another patient or practice.

Insurance files use the existing size/type checks, hash verification, quarantine, scanning job and clean-only downloads. Front desk can upload and download insurance files, but cannot retrieve clinical files. Document-based verification requires at least one clean supporting file from that same policy. Uploading or linking a card never establishes eligibility. ClamAV remains required to make newly uploaded files available; no mock scanning is used.

Clinical Patient Activity shows insurance actions, revision differences and links to the insurance workspace. Front desk sees insurance-specific source and change history in that workspace without gaining access to clinical Patient Activity. Patient exports include policies, immutable revisions/evidence, document classifications, and the existing clean files. Existing signed charts/PDFs are not rewritten by insurance changes.

## Next phases

[Phase 2](eligibility.md) now provides the provider-neutral eligibility contract, local synthetic responses, explicit review and immutable source history. A live clearinghouse connector remains dependent on payer/enrollment/access checks. VSP vendor access remains a separate prerequisite. Claims, fee schedules, a financial ledger, payment collection, ERA posting, automated benefit calculations, provider-specific payer rules, and automated secondary coordination are not implemented by Phase 1.

[Phase 3 billing foundation](billing.md) now adds reviewed charges, date-effective fees, invoices, and a manual-payment ledger. Recorded benefits and sandbox eligibility results do not calculate patient liability or post ledger entries.
