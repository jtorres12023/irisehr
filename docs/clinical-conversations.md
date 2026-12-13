# Clinical conversations (15C)

Implemented December 2, 2026, for the local synthetic application. This adds adult patient clinical messaging alongside the existing billing portal, intake and explicit document release workflows. Dependent/proxy authorization remains deferred to 15D.

## Enable messaging

Administrators open **Practice settings → Clinical messaging** (`/settings/clinical-messaging`) to review response expectations, urgent-use guidance and availability. Editable demo wording starts **disabled**. Adoption creates an immutable policy version; no messaging policy or message is seeded automatically. Pausing messaging blocks new patient messages while preserving readable conversations and allowing the practice to finish replies.

The response expectation is patient-facing text, not a calculated or monitored service guarantee. Staff explicitly set follow-up dates in clinic time. No business-day response deadline, after-hours routing, emergency detection, SMS/email alert or external notification is generated. The guidance directs patients to contact the practice directly for urgent concerns and use local emergency services for emergencies; the practice must review its own wording before enabling the feature.

## Patient workflow

Adults with current verified self-service portal access use **Portal → Clinical messages** (`/portal/messages`). They choose a general, follow-up, prescription or symptom topic, enter a subject and message, and acknowledge the current urgent-use and response guidance. Topics do not automatically diagnose, prioritize or reroute a message. New conversations enter **Needs review** with the optometrist team and no assumed owner or date.

Original text, exact guidance/version at send time, adult access/version, attributed sender and operation fingerprint are retained. Patients see only their own subjects, messages, explicitly published clinician replies and generic conversation status. Private notes, staff routing/ownership, follow-up dates, resolution/reopening reasons and private version numbers are excluded. Private staff work does not change the visible conversation version or last public update time.

A new patient message always returns the conversation to **Needs review**, including an explicitly labeled send-and-reopen action after resolution. It retains prior ownership/team/date so outstanding follow-up is not silently discarded. Disabled/reset access, changed identity requiring reverification, minors and foreign patients/practices cannot read or post. Adult/current-session checks also run before unchanged request replay.

## Staff workflow

Open **Work queues → Clinical messages** (`/clinical-messages`), or **Patient chart → Orders & results → Clinical messages** (`/patients/[id]/messages`). The inbox provides patient/MRN/subject search, status/team filters, mine/needs-active-owner/overdue views, complete practice counts and 50-row pagination. Resolved conversations are excluded from the default open view. An inactive owner or one whose clinical/team eligibility changed returns to visible reassignment work.

Technicians and optometrists can read clinical conversations, add **private staff notes**, route between clinical teams, assign an active eligible owner, set a clinic-date follow-up and reopen resolved work. Optometrists additionally have a separate permission to publish clinical replies and resolve conversations. Administrative-only and registration roles do not gain clinical message access from billing, portal management or settings permissions.

Patient-visible replies require an exact preview and explicit publication approval. Publishing changes status to **Waiting patient**; this does not assert that the patient read it. Resolution requires an explicit clinician reason and a published reply after the latest patient message. Private notes cannot count as replies or clear unanswered work. A resolved conversation must reopen before another staff reply or routing change.

Reply and private coordination forms are separate. **Refresh conversation (keep draft)** reloads history while retaining entered text. A changed review basis clears approval and preview; the user must review the new history and confirm again. Stale sends preserve drafts and publish nothing. Private notes/routing cannot invalidate a patient's visible compose version. Unchanged retries replay the original result; changed payloads cannot reuse an operation key. Uncertain outcomes instruct the user to retry unchanged rather than assume the first send failed.

This baseline supports patient-started conversations and staff replies. It does not add staff-initiated outreach, attachments, canned replies, automated triage, read receipts or live notifications. Documents continue to use the explicit 15B publication/download workflow. Messages and workflow changes do not automatically change signed charts, clinical lists, prescriptions, consent decisions, appointments or tasks.

## Protection and evidence

Additive migrations **74–75** add immutable policies, conversations and event history with forced row-level security, actual staff permission checks, current adult ownership, exact policy snapshots, sequenced state transitions and atomic first-message pairing. A fixed-shape trigger records patient-origin Activity evidence while preserving restrictive general audit policies. Portal-safe functions expose allowlisted fields; raw conversation/event/policy administration tables remain unreadable to portal sessions.

Patient locks serialize posts, replies, workflow changes and portal access changes. A policy lock serializes adoption/pause against the final patient guidance check. Full private event versions/fingerprints protect staff actions; a separate public version protects patient sends without revealing private events. Source/status checks are enforced both in services and database guards.

Patient Activity links message/workflow changes to the conversation. Staff read access is audited without advancing the patient's last-change stamp. Record schema 7 adds `clinicalConversations` schema 1 in the existing repeatable-read capture: original threads, exact messages/replies, private staff notes, ownership/due/status history and acknowledged policy snapshots. Private evidence remains restricted to staff clinical exports. Existing 15B exports retain their original approved PDFs and hashes.

## Local bounds

Complete-evidence limits reject oversized data rather than silently truncate: 500 policy versions per practice; 500 conversations per patient; 1,000 total events per conversation; 10,000 events per patient export/workspace; 2,000 conversations per practice inbox capture; and 500 eligible staff choices. Messages/private workflow reasons are limited to 10,000 characters; policy guidance to 2,000 characters per field. Larger datasets require a later paging/scaling pass. Overdue means an unresolved conversation's follow-up date is before today's clinic date; a due date of today is not yet overdue. Missing follow-up dates remain visible. Screens use clinic-local message timestamps; immutable stored timestamps are UTC.

See [verification](verification.md). **15A–15C are complete for adult self-service access.** 15D dependent/proxy authorization remains deferred pending reviewed requirements. The next scheduled main phase is **16B availability and patient requests**; live transport, devices, readiness and controlled pilots remain later work.
