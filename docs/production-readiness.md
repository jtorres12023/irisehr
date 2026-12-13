# Production-readiness backlog

Status: **not ready for live clinical use**. Application correctness tests do not establish HIPAA compliance, regulatory fitness, or clinical safety. These are required implementation and validation milestones before changing the synthetic-only guard.

## Identity and access

- Replace local password login with Cognito OIDC authorization-code flow, PKCE/state/nonce validation, MFA enforcement, and validated logout/session revocation.
- Implement reviewed invitation, recovery, role assignment, provider credential/license management, and deprovisioning workflows. Keep practice administration distinct from clinical signing authority.
- Add centralized abuse protection, session inactivity policy, support access with explicit approval/expiry, and security event monitoring. Recheck authorization throughout workflows.

## Infrastructure and operations

- Implement and review infrastructure as code for private RDS PostgreSQL, ECS application/worker workloads, private S3/KMS, managed secrets, TLS, network boundaries, and minimal IAM roles. No AWS resources have been provisioned by this implementation.
- Execute applicable BAAs and verify each PHI-processing vendor/service configuration. Establish separate AWS accounts/environments; synthetic data only in development/staging.
- Replace local filesystem attachments with private versioned object storage and isolated malware scanning; protect clinical original PDFs and audit exports from unauthorized modification.
- Implement encrypted database/object backups, monitoring, alerting, patching, incident response, and staff training. Test database + attachment recovery together. Demonstrate RPO ≤15 minutes and RTO ≤4 hours; these targets are not currently verified.
- Add controlled migration deployment/rollback procedures, connection/load testing, background-job monitoring, recovery leases, and dependency/security scanning in CI.
- Review all DTOs, database-role privileges, cache behavior, CSP, logs, crash reports, download paths, and tenant boundaries through an independent penetration test. Resolve critical/high findings.

## Clinical and regulatory validation

- Have the Idaho pilot optometrist approve every template, required-field policy, terminology, prescription units/precision, laterality behavior, measurement provenance, and missing/unknown representation.
- Validate current Idaho optometry record retention, prescription fields/validity, provider identification/signature requirements, minor/guardian access, and legal-hold/disclosure procedures. Do not adopt an old administrative rule or generic six-year retention default without checking current authority.
- Verify FTC spectacle/contact lens release workflows, acknowledgment/refusal evidence, retention periods, expiration exceptions, seller verification requests, and necessary response queues with qualified reviewers.
- Add void/replacement prescription workflows and signed correction relationships, with traceable reasons. Never silently edit an issued prescription.
- Decide certified-EHR/program requirements with the pilot. No ONC certification is claimed. Add required interoperability, access/export, or reporting capabilities before promising replacement compatibility.
- Integrate a licensed/current diagnosis and procedure terminology source if coded billing handoff is relied upon; current code fields are free text.

## Pilot acceptance

- Observe the practice's existing workflow and measure documentation time before comparing the prototype.
- Review synthetic comprehensive, contact lens, and problem visits with the pilot clinician, then run a supervised shadow workflow with an explicit record-of-truth policy.
- Train every role; rehearse failed saves, conflicting edits, prescription corrections, missing attachments, downtime, restoration, and record export.
- Validate no omitted findings or prescription errors; target a ≥20% reduction in median documentation time without reducing chart completeness. This has not been measured.
- Define a small permitted live cohort, support coverage, stop/rollback criteria, and reconciliation with billing/prescribing systems before live patient entry.

## Explicitly deferred product scope

The device-neutral synthetic import foundation is now implemented: CSV/JSON adapters, HTTP ingress, connection-scoped credentials, review inbox, structured refractions, and an offline reference simulator. Production instrument work still needs vendor-specific adapters, validated hardware exports, encrypted connector queues/storage, installation/update management, rate limiting, monitoring, and physical-device acceptance testing.

Electronic medication prescribing, live claims/eligibility/payment collection, optical inventory/orders, live patient identity/invitation delivery and proxy access, vendor-specific physical device connections, bulk historical migration, specialty disease-management templates, AI documentation, public subscription/signup, and generalized external FHIR APIs. The synthetic billing portal and local payment simulator are implemented; see [portal boundaries](portal.md).
