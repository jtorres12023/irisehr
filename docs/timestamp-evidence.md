# Event timestamps and preserved evidence

Implemented in **UX-C1C**, December 13, 2026. [The correction plan](ux/correction-implementation-plan.md) and [UX-02](ux/ux-02-findings.md) / [UX-03](ux/ux-03-findings.md) describe the original observations. Participant retesting remains pending.

## What changed

Migration `202612130081_timestamp_evidence` makes **106 reviewed timestamp defaults across 104 tables explicitly UTC** and adds separate immutable evidence. Shared Prisma connections also request UTC as defense in depth; no cluster-wide timezone or original record value is changed. Direct SQL writers remain protected by explicit defaults even when their connection uses America/Boise.

| Reviewed column  | Count | Meaning                                                  |
| ---------------- | ----- | -------------------------------------------------------- |
| createdAt        | 100   | Record/event creation instant                            |
| consentAt        | 1     | Permission attestation instant                           |
| termsEffectiveAt | 1     | Collection terms change instant, not a calendar due date |
| receivedAt       | 1     | Instrument receipt instant                               |
| issuedAt         | 1     | Prescription issuance instant                            |
| releasedAt       | 1     | Prescription release instant                             |
| recordedAt       | 1     | Refraction recording instant                             |

Date-only clinical dates, birthdays, due dates, provider-hour wall times and appointment intervals are not shifted or converted. Timestamp column types stay unchanged. The migration preserves CURRENT_TIMESTAMP’s transaction-time semantics using an explicit UTC expression.

## Evidence states

`EventTimestampPolicy` records the reviewed column and its contract cutover. `TimestampEvidence` stores append-only source references, hashes, original values, evidence versions and provenance:

- **UNVERIFIED:** a baseline for the original stored field at migration time. No historical timezone or offset is guessed.
- **UTC_CONTRACT:** insert-time evidence of the forward UTC storage convention, including the inserted source snapshot. This is not clinical review or proof that every user-entered date is factually correct.
- **INVESTIGATED:** a separate, explicitly reasoned interpretation referencing an exact source hash and prior evidence entry. Original history stays unchanged.

Source hashes bind the complete captured source snapshot. On appointment-history reads, a mismatched hash suppresses the interpreted instant and exposes uncertainty. These checks are especially useful for immutable revisions. Other mutable records may later change: their insert-time evidence remains a historical snapshot, not a blanket validation of every later edit. Per-record interpretation in this release is deliberately limited to appointment revision creation events. Other historical fields remain unverified unless separately supported; this release does not certify or silently backfill all old times.

Runtime access is read-only, tenant-scoped and blocked from patient-portal contexts. Global authentication-source evidence is not available through a clinic’s tenant reads. Metadata cannot be updated or deleted; policy definitions are immutable too. New proof entries are database-generated, with owner-only investigation append operations protected by source/chain checks. No application HTTP write endpoint was added.

## Staff presentation and exports

Appointment history shows proven/interpreted event times in the clinic timezone, including seasonal MST/MDT and the IANA timezone. Expanding a revision shows its original unzoned value and separately recorded evidence. Unverified legacy values are displayed as original values with an explicit unverified basis, rather than converted to an apparently accurate instant.

Staff workspace footers explain historical uncertainty without shifting the current application date. Administrators can open **Settings → Event time evidence** to review the classification inventory and latest evidence-entry counts. Counts describe metadata, not a clinical or whole-database accuracy assessment.

Patient ZIPs retain original revision fields and add `timestamp-evidence.json` plus per-revision `eventTime`. Record schema remains 7 with additive `timestampEvidenceSchema: 1`. `appointmentSnapshotTimeBasis` is UTC; `appointmentRevisionTimeBasis` is now **EVIDENCE_DEPENDENT**, correcting the old blanket UTC assertion. A legacy serialized `createdAt` string retains its original representation for compatibility; its Z suffix alone is not evidence that the historical storage basis was correct. Read the attached originalValue/status/interpretation rather than treating every original string as a verified instant.

Original signed PDFs, snapshots, posted amounts, source rows and appointment start/end values remain unchanged. Hashes and interpretation reasons stay available independently of the original author’s identity.

## The two reported bookings

Investigation found that CURRENT_TIMESTAMP had been cast to an unzoned local value in a Boise session, while confirmation was an explicit UTC instant. The supplied test-session times and original confirmation evidence corroborate the basis for these two specific creation records:

| Appointment                         | Original creation value | Separately interpreted instant | Clinic presentation     |
| ----------------------------------- | ----------------------- | ------------------------------ | ----------------------- |
| Emma, `cmxm49dcb0009tx1yeieb3ez3`   | 2026-12-13T10:27:18.711 | 2026-12-13T17:27:18.711Z       | Dec 13, 10:27:18 AM MST |
| Jordan, `cmxm4jwzf000mtx1yub0fljka` | 2026-12-13T10:35:30.735 | 2026-12-13T17:35:30.735Z       | Dec 13, 10:35:30 AM MST |

Two investigation entries were appended, attributed to **Codex UX-C1C implementation investigation**, explicitly recording that this is automated implementation investigation, not human clinical review. Replaying the same operation creates no additional entry. The appointment dates/times remain Emma’s December 14 9:00–9:30 AM and Jordan’s December 14 1:30–2:00 PM Boise visits.

Do not apply the observed seven-hour difference globally. Other rows may have explicit UTC inputs, different historical session settings or ambiguous local times.

## Owner investigation tool

The local tool targets only the marked `iris_demo`, deriving its connection without switching `.env`. Runtime accounts cannot append this evidence.

```sh
npm run demo:time-review -- /absolute/path/to/private-review.json
npm run demo:time-review -- /absolute/path/to/private-review.json --apply
```

Preview is the default. Input is one object or an array, containing:

```json
{
  "operationKey": "a persistent UUID for this exact investigation",
  "practiceId": "selected practice ID",
  "revisionId": "original appointment revision ID",
  "expectedSourceHash": "64-character original source hash",
  "expectedPreviousId": "latest evidence entry ID",
  "basisZone": "America/Boise",
  "reason": "Specific reason for the interpretation",
  "evidence": "Supporting evidence and limits; distinguish investigation from human clinical review",
  "recordedBy": "Actual operator or investigation attribution"
}
```

Keep inputs and receipts private. Obtain IDs/hashes through an authorized read-only owner investigation; do not guess them. Review the proposed original/interpreted values before applying. Source drift, changed prior evidence, operation-key reuse with different content, invalid zones and ambiguous/nonexistent DST wall times fail without rewriting originals. A later interpretation must append another entry against the current chain, not edit a prior entry. There is no automatic bulk historical repair.

## Verification and preservation

The pre-change demo checkpoint and original source baseline were restored into temporary verification databases and matched all 173 captured tables. Post-migration comparisons matched **all 172 original domain-table fingerprints** in both databases; only the migration ledger and two new metadata tables were expected to change. Original source still has 220 practices / 1,013 patients; the demo retains 85 patients, including the UX-created Jordan record.

One justified broader service boundary ran for the shared-client/default/trigger change: **909 tests across 60 files passed**, including seven new timestamp tests. Five distinct browser scenarios passed across timestamp/history/export/access and existing visit workflows; timestamp cases were also checked in a Tokyo browser timezone. Winter/summer formatting, DST gaps/repeated minutes, UTC/Boise database sessions, delayed confirmation, immutable metadata, owner-only review, replay, and source hashes were exercised. Live read-only review verified the two reported records, an unverified legacy example and Jordan’s original-plus-interpretation ZIP.

The final 175-table demo checkpoint restored successfully. TypeScript, formatting and the optimized build passed. Private proof is under `.local/demo/review/ux-c1c/`. No full browser regression or repeated full service suite was run after the subphase’s presentation/test-locator adjustments. Other historical fields without evidence remain uncertain; participant closure and the remaining UX corrections are still separate work.
