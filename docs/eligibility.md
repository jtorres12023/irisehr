# Eligibility workflow — Phase 2

This iteration provides a provider-neutral eligibility contract, a local simulator, immutable request/response history and an explicit staff review workflow. The user has not selected or opened a clearinghouse account. No vendor SDK, credentials, outbound endpoint, real payer directory, 270/271 transport/parser or VSP interface is connected. This is a versioned application JSON contract, not a claim of standards certification. No API argument or environment flag in this implementation switches it to live eligibility.

## Staff workflow

Open **Manage insurance**, select a current medical or vision coverage record, and choose **Check eligibility · simulator**. The dialog previews the patient/plan and service scope. On an appointment-linked page, provider, location, service date and benefit follow that appointment's explicit insurance needs. Set those needs first if they are unspecified or do not match the policy. On a standalone patient insurance page, staff choose the date, benefit, provider and location.

Select a compatible **synthetic** medical/vision route and a scenario. A synthetic vision route does not demonstrate connectivity to VSP, EyeMed or another actual payer. Available scenarios include active coverage, inactive coverage, partial information, unknown coverage, an active plan with an uncovered service, request rejection, timeout, mismatched identity/scope and malformed responses.

**Run eligibility simulation** records the request before calling the local adapter and retains the response afterward. Staff review the source identity/scope, plan coverage, service-specific coverage, completeness, exact benefit amounts and unknown values, network status, reported authorization requirement and warnings. Null source amounts remain unknown; zero remains an explicit value. An active plan alone is not interpreted as coverage for the requested service. Eligibility never requests an authorization or modifies an appointment's authorization requirement.

Recording a review requires a note, explicit identity/scope attestation and acknowledgment of partial information/warnings. The result remains separate until reviewed. Dismissal also requires a note and retains original evidence. Invalid, rejected or failed requests cannot become benefit determinations. History shows the requester, source receipt, review decision, reviewer, notes, original response and explicit retry linkage. Refresh the page to see requests made by another session.

## Synthetic versus actual verification

Every registered request is SANDBOX. A reviewed simulation creates an InsuranceEvidence verification with method ELIGIBILITY, environment SANDBOX, and a result reference. It is labeled as simulated in the insurance history and excluded from appointment readiness. It does not supersede manual portal/phone/document verification, authorize services, create charges or claims, or mark real benefits as checked. A newer unknown simulation cannot displace earlier real manual verification.

The manual-evidence service rejects eligibility-originated payloads, including attempts to forge LIVE provenance. Only the dedicated review service can attach eligibility provenance. The database currently constrains request environment to SANDBOX. A real connector will require an intentional implementation/migration and cannot be enabled by submitting a different adapter ID.

## Contract and persistence

- `EligibilityAdapter` defines an adapter identity, environment, available payer routes and an asynchronous `check(requestId, snapshot)` operation. Vendor calls must use the durable request ID as their transport idempotency key and execute outside database transactions. Only the local simulator is registered.
- `EligibilityRequest` retains a server-built snapshot of the patient, subscriber, policy/version, provider/location, selected test payer, service date/category, optional appointment needs, scenario, actor and time. Input versions are checked while the patient is locked. IDs remain strings, including leading zeros.
- Request idempotency keys are scoped to the practice. Identical replays return the original request/result; changed details with the same key are rejected. An advisory transaction lock prevents concurrent duplicate request creation and only the original creator runs the adapter.
- `EligibilityResult` preserves the original response string, normalized data, outcome, error code/message and server receipt time. Validation rejects mismatched patient/member/DOB/provider/location/payer/service scope, invalid data types and contradictory coverage/service status. Errors never imply inactive coverage. Adapter exceptions produce a generic failure without exposing exception details.
- `EligibilityReview` preserves one explicit accept/dismiss decision, note, actor/time and any linked insurance evidence. Accepted reviews compare current insurance workspace version, displayed/current patient identity version, request policy version/status and appointment scope. Changed or cancelled appointments and stale source details require a fresh request. Original rows are protected against update/delete and practice/patient/policy links use composite foreign keys with RLS.
- There is no background dispatcher in this local-only iteration. A request committed without a result remains visibly pending; it is not re-executed on an idempotent replay. Staff can refresh history or explicitly start another check with a new key and a link to the earlier request. Automatic retry/recovery and live-provider delivery reconciliation belong in the eventual durable transport worker.

Clinical Patient Activity links eligibility actions to the insurance workspace. Front desk retains insurance-specific access without obtaining clinical activity/chart permissions. Patient exports include requests, original snapshots, raw/normalized results and review evidence. Existing clinical snapshots and PDFs are not rewritten.

## Before a live connector

Select the clearinghouse based on actual payer/transaction support and access terms; configure verified provider/location billing identifiers and payer/enrollment mappings; implement the vendor adapter, bounded transport timeouts and durable delivery/recovery; and test identity/dependent handling, benefit-category mappings, errors, idempotency, response correlation and test/production isolation. Do not label an adapter-mapped request context as payer-verified identity unless the vendor response supports that assertion. VSP eligibility/authorization access remains a separate question. The application's existing production-readiness requirements still apply.
