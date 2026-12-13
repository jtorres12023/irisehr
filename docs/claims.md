# Claims · Phase 4

This phase implements a provider-neutral claim preparation workflow and a **local synthetic clearinghouse simulator**. No network request, clearinghouse SDK, credential, payer enrollment, VSP connection, claim transmission, remittance, or funds movement is involved. The preserved JSON is the internal `iris-claim-sandbox-v1` contract; it is not an 837 transaction or a certified claim export.

## Staff workflow

Open **Billing → Claims**, or choose **Prepare / view claim** on an issued invoice. Claim preparation is available for positive insurance-pending services. There is one claim workspace per invoice. Patient-assigned charges are excluded; all insurance-pending lines must be represented exactly once. Quantities, provider assignments, dates and amounts come from the original invoice and cannot be entered as arbitrary claim amounts.

Choose the patient's primary policy. Plan, member, payer routing identifier and subscriber details come from versioned Insurance records. Patient identity comes from Patient details. Enter claim addresses, billing provider identifiers, rendering-provider NPIs, service facility, diagnosis references, place-of-service references, modifiers, diagnosis pointers and an optional authorization reference. The current implementation accepts US addresses and primary coverage. For a self subscriber, the patient's identity and address provide the subscriber source. Other subscriber identities come from the selected policy, with a separate claim address.

Save the draft, resolve the saved-draft checklist, explicitly mark reviewed, and confirm queuing to the local simulator. Saving edits clears review. A reviewed snapshot binds patient identity, coverage versions, the issued invoice and the pending-charge ledger. Changes invalidate review or block queued work before dispatch. If insurance-pending amounts were adjusted, use the invoice correction/replacement workflow rather than silently altering claim quantities or amounts.

The local checks cover field presence, identifier/code-reference syntax, primary coverage and recorded date boundaries, unique service/provider links, diagnosis references and positive exact-cent totals. They do **not** verify real code dictionaries, clinical appropriateness, NPI checksum/registration, provider enrollment, tax identity, payer rules, authorization validity, network status or claim-format certification. Recorded eligibility benefits do not determine claim amounts or patient liability.

## Queue and simulated outcomes

Each queue action freezes the reviewed snapshot into an immutable, numbered submission. A practice-scoped UUID and payload fingerprint make unchanged retries idempotent. A different payload cannot reuse a submission key, and a second queue action cannot duplicate a currently queued claim.

Use **Run queued simulation**, or run the optional independent worker:

```sh
npm run claims:worker
npm run claims:worker -- --once
```

The worker is separate from document scanning and has no ClamAV dependency. It processes up to 25 queued jobs per practice per pass and recovers abandoned processing through status lookup after five minutes. `--once` performs one bounded pass; start another pass to drain additional queued jobs. It leaves uncertain completed transmissions for deliberate staff reconciliation. Do not interpret leaving the app server running as starting this optional worker.

Available scenarios:

| Scenario | Result |
| --- | --- |
| Clearinghouse accepts | Transport and simulated clearinghouse acknowledgments; no payer approval or payment |
| Clearinghouse rejects | Rejection with a synthetic coding-reference correction task |
| Payer rejects | Clearinghouse acceptance followed by a simulated payer rejection |
| Timeout | Receipt remains uncertain; status lookup resolves the original submission as accepted |
| Invalid / mismatched response | Raw response retained, no trusted acknowledgment; lookup returns a correlated simulated rejection |

Acknowledgments are checked for schema, environment, submission/claim/invoice/payer/amount correlation, stage ordering and terminal outcome. Transport receipt alone does not establish claim acceptance. The last valid acknowledgment determines the simulation outcome. Unknown or invalid responses never become acceptance or a financial payment.

Processing acquires a patient lock, reserves a lease, performs the adapter operation outside the transaction, and finalizes only the matching active lease. Another process cannot dispatch the same reserved job. Uncertain transmissions are locked against edits and resubmission; **Check transmission status** looks up the original submission. Expired processing leases use lookup, never an automatic fresh transmission. Reconciliation retains both the initial uncertainty and the later response.

## Corrections and closure

Rejected claims may be corrected, saved and reviewed again. A correction reason is required. The new submission automatically links to its predecessor; original snapshots, raw responses, hashes, acknowledgment stages and attributed changes remain intact. Accepted claims cannot be edited or sent again through the correction workflow.

An administrator can **Close local simulation** with a reason and explicit acknowledgment. This preserves the claim, cancels queued/uncertain local work and releases invoice correction restrictions. Active processing must finish or be reconciled first. Closure sends no external cancellation. Closed claim history is immutable. When replacing an accepted claim's source services, close the local simulation, void/correct the invoice as appropriate, and prepare a claim from the replacement invoice.

Invoices with queued, uncertain or accepted simulations cannot be voided or have their insurance-pending charges credited until the local simulation is closed. Patient payments and credit allocations remain independent. Simulated acceptance, rejection, lookup and closure never post charges, payments, write-offs or insurance adjudication to the ledger.

## Access and preserved sources

Administrators, front desk and optometrists can use claims through a dedicated permission. Administrative closure requires the existing administrative correction permission. Billing access does not grant clinical chart access. Technicians cannot access claims pages, submission JSON, claim activity or financial export records.

Claim state is versioned. Immutable ClaimEvent records retain draft changes, review snapshots and processing decisions with actor/time attribution. Immutable ClaimResponse records preserve raw response text, SHA-256 of the stored text, normalized acknowledgments and outcome. Submission identity, original snapshot, scenario, routing adapter and predecessor are database-protected; only processing status/lease metadata may change. PostgreSQL RLS and composite practice/patient foreign keys apply to all four claim tables.

**Download preserved simulation source (JSON)** returns an authorized, audited submission and its responses. Patient ZIP schema 5 now includes additive `billing.claims` data, its events, submissions and responses when the user has clinical export and billing permissions. Front desk can download claim sources without obtaining a clinical ZIP. Technician exports exclude the entire billing section and billing-related activity.

## Live integration prerequisites

A future adapter can implement `send` and `lookup` against this reviewed-source contract. Live submission remains disabled in the registry and database. Before enabling it, select a clearinghouse and verify account/enrollment access, payer-specific routing, provider/subscriber identifiers, actual transaction mapping/validation, acknowledgment levels, vendor idempotency/status lookup behavior, uncertain-delivery recovery, secure credentials and production deployment requirements. VSP access remains a separate vendor prerequisite. Secondary coordination, claim replacement/void transactions, claim status polling, ERA posting, statements and payment processing remain future phases.
