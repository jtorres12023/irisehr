# Remittances · Phase 5

This phase adds provider-neutral remittance review, a local payer-response simulator, and explicit posting into the synthetic ledger. No payer/clearinghouse is contacted, no real ERA/835 file is parsed, and no money is collected, transferred, refunded, or recovered. The internal format is `iris-remittance-sandbox-v1`. Original patient receipts, invoices, clinical records and PDFs are retained.

## Staff workflow

1. Open **Billing → Remittances**, or **Simulate remittance** on an accepted claim submission. Choose the accepted submission and a scenario. An optional source reference allows duplicate/conflict exercises; leaving it blank generates a unique reference.
2. Receipt preserves the raw report, its SHA-256, normalized data and authenticated request/actor. Receipt alone never changes the ledger. Correlation checks bind the expected submission, claim, patient, invoice, payer and exact service amounts. A mismatched report is labeled **Requested for; report not matched**, rather than presented as verified patient adjudication.
3. Review billed/allowed/payment/adjustment/patient/unresolved amounts and each reason. Allowed amounts remain unknown when reported unknown. Service amounts cannot be edited into agreement; obtain a corrected source instead. Invalid or inconsistent reports are retained as exceptions and cannot be posted.
4. The posting preview compares the current invoice's patient and insurance balances before and after the proposed entries. Record a review note, acknowledge the source and amounts, and separately confirm any documented patient responsibility. Then explicitly confirm posting to the synthetic ledger.
5. Follow up on denied or unresolved amounts in **Needs attention**, including posted partial or denied reports. There is no automatic patient charge for a denial. Source exceptions may be retained or dismissed with a reason without posting.

Current scope is one cumulative normalized adjudication per claim. A replacement report requires reversing the prior active posting, using a new source reference, and reviewing again. Incremental/supplemental remittances, secondary coordination, batch remittances spanning multiple claims, reversals/replacements encoded in an actual 835, and real EFT/bank reconciliation are future adapter/workflow work. The simulator selector is bounded to the latest 100 accepted claims; the inbox offers patient search and attention/all/exception/posted filters with explicit limited-result notices.

## Normalized amounts and checks

Each service represents the original submitted insurance-pending charge. The report must contain every submitted service exactly once, with the same billed amount. References, environment and currency must match the expected contract. Monetary fields are bounded nonnegative integer cents, with no inferred zeros for unknown allowed amounts.

For an adjudicated service:

```
billed = payment + contractual adjustment + patient responsibility + unresolved
allowed + contractual adjustment = billed
allowed = payment + patient responsibility + unresolved
```

A settled service has no unresolved amount. Partial services retain a positive unresolved amount. A denial needs a reason, reports an unknown allowed amount, and leaves the full original amount insurance pending with no payment, adjustment or patient transfer. Contractual adjustments and patient assignments require their respective reasons. A positive reported payment also requires a payer payment reference, and the claim payment total must equal the sum of service payments. Future report dates are rejected.

Reasons in this local contract are attributed source text, not validated CARC/RARC dictionaries or a decision engine for legal patient liability. Reviewers must verify the source and responsibility basis; eligibility benefits and claim acceptance never infer payment or liability.

## Ledger posting

A reviewed $100.00 insurance-pending service with a $60.00 payer payment, $20.00 contractual adjustment and $20.00 patient responsibility produces:

| Ledger entry | Insurance pending | Patient responsibility |
| --- | ---: | ---: |
| Payer-reported payment | −$60.00 | — |
| Contractual adjustment | −$20.00 | — |
| Responsibility transfer, outgoing | −$20.00 | — |
| Responsibility transfer, incoming | — | +$20.00 |

The transfer pair has zero net account effect. Payments and adjustments reduce the recorded amount owed. Existing patient-assigned charges, cash receipts, allocations and unallocated credit remain separate. Credit is not automatically applied to new patient responsibility. Payer-reported payments use `INSURANCE_PAYMENT`, not the patient `PAYMENT` kind, and therefore cannot become spendable patient payment credit. All new rows are labeled SANDBOX and linked to an immutable posting and source remittance. Zero-value rows are omitted; a fully denied report can be reviewed/posted as evidence without fabricating ledger entries.

Financial posting uses the existing patient row lock, expected account version, practice-scoped operation UUID and payload fingerprint. Review binds a source fingerprint covering patient/source versions, invoice/claim state and current ledger/allocations. Posting repeats the source checks and verifies the saved plan before committing. A changed source/account requires a fresh review. Current pending amounts must still match the original submitted services; manual pending-charge changes must be corrected before posting. A partial unique database index prevents two active postings for the same claim.

The account invariant remains:

```
confirmed patient due + insurance pending − unallocated patient credit = net ledger entries
```

## Duplicates and exceptions

Request UUIDs are immutable and idempotent; a different payload cannot reuse a request key. The external identity combines practice, registered adapter/environment, payer, remittance reference and submission reference. Identical normalized reports return the existing source and append receipt evidence without a second posting. Conflicting contents with that identity are preserved in a separate unpostable exception linked to the original. Source payloads and normalized amounts cannot be rewritten, including after dismissal/reversal.

Simulation scenarios include settlement, partial payment, denial, unmatched submission, wrong payer, unbalanced amounts, invalid source and missing responsibility reason. There is no manual override that silently matches a report with incorrect correlation. Obtain a corrected report/reference and retain or dismiss the original exception with a reason.

## Reversals and source protection

Administrators may reverse a complete posting with a reason and explicit acknowledgment. Reversal appends opposite entries linked to every original row, restores the original insurance-pending amount, and reverses the posted patient transfer. It does not refund or recover money. If dependent patient allocations or credits would leave patient responsibility negative, unapply/reverse those dependent records first. A reversal is idempotent and cannot be repeated as a fresh correction of the same posting.

An active posting blocks invoice voids, manual insurance-pending credits and administrative claim closure. Reverse the remittance first; any remaining claim simulation restrictions still apply. A reversed or dismissed source is final history. A replacement needs its own source reference and review. Review notes, posting evidence, raw response, hashes, receipt attempts, reversals and original invoice/PDF bytes remain available.

## Permissions and source exports

Administrators, front desk and optometrists have the separate remittance permission. Reversals require the existing administrative correction permission. Billing authority does not grant clinical-chart access. Technicians cannot view remittance pages, source downloads, ledger records or remittance activity.

Remittance source/identity is database-protected. Request, event and posting tables are append-only; PostgreSQL RLS and composite practice/patient foreign keys apply throughout. Review and posting actions are origin/auth checked and audited. Financial activity links to the relevant remittance for permitted users and remains excluded from technician activity/exports.

**Preserved source JSON** is an authorized, audited download of the original/normalized source and receipt/review/posting history. Patient ZIP schema 5 adds `billing.remittances`, with requests, events and postings, for users with both clinical-export and billing authority. Ledger entries carry their posting IDs. Front desk can download financial sources without receiving a clinical ZIP. Source JSON is the internal sandbox contract, not a certified 835 export.

## Future live integration

The adapter boundary returns a raw normalized source for ingestion and review. The registered implementation and database allow SANDBOX only. A live clearinghouse adapter requires vendor access, reliable external remittance/claim identity, actual 835 mapping, reason/group semantics, batch matching, supplemental/correction rules, secure delivery/credentials, duplicate control, payment trace/bank reconciliation, and production deployment validation. Claim acceptance remains distinct from payer adjudication and funds receipt.
