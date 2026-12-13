# Device-neutral instrument imports · versions 1 and 2

This implementation accepts **synthetic refraction measurements** through a shared ingestion/review pipeline. It is a foundation for later vendor adapters, not a universal device driver. No instrument control, serial-port reader, watched-folder service, FHIR endpoint, HL7 v2 listener, or DICOM receiver is implemented.

## Workflow and boundaries

1. A practice administrator registers a logical source in **Practice settings → Instrument connections**. The seed adds an Iris simulator per practice.
2. A technician/optometrist uploads Iris CSV/JSON, or an authenticated connector submits a batch.
3. The EHR validates the batch and stores its original text, normalized values, source identity snapshot, adapter/version, receipt time, digest, and warnings/errors. Original data and provenance cannot be edited.
4. Valid batches enter `PENDING`. Invalid batches enter `ERROR` and remain available for investigation. Correct the file and submit again; a failed raw payload is retained under its content-derived identifier.
5. The **assigned optometrist** explicitly selects the patient and draft encounter and confirms identity, laterality, units, and cylinder convention. Unknown measurement time needs separate acknowledgment. Source IDs/names do not automatically match patients.
6. Acceptance appends an immutable refraction record, advances the encounter version, and records attribution atomically. It does not populate/overwrite the legacy finding fields or issue a prescription. Rejection records an immutable reason and adds no clinical readings.

Accepted refractions appear in the encounter, signed snapshot, stored original PDF, print view, and patient export. Exports use schema version 4 and include original payloads only for imports explicitly accepted into that patient's encounters. Existing signed records remain unchanged. Clinicians can add further reviewed sets with explanatory notes; editing/removing earlier sets is disabled.

## Common JSON envelope

`POST /api/v1/instrument-results`

Required headers:

```text
Authorization: Bearer <one-time-issued-ingest-token>
X-Iris-Connection-Id: <registered-connection-id>
Content-Type: application/json
```

```json
{
  "schemaVersion": 1,
  "messageId": "device-message-001",
  "patient": {
    "sourceId": "SYNTHETIC-001",
    "name": "Example synthetic patient",
    "dateOfBirth": "1990-01-02"
  },
  "encounterReference": "optional-source-exam-reference",
  "refraction": {
    "stage": "SUBJECTIVE",
    "cylinderConvention": "MINUS",
    "measuredAt": "2026-11-28T09:15:00-07:00",
    "eyes": {
      "OD": { "sphere": "-1.125", "cylinder": "-0.50", "axis": 180 },
      "OS": { "sphere": "-1.50", "cylinder": "-0.25", "axis": 175 }
    }
  }
}
```

- `messageId` is stable across retries and unique per connection. Generate a new ID for a genuinely new measurement, even if the values repeat. Do not change an ID's contents to correct an earlier delivery.
- Practice/device authority comes from the credential and connection header. Caller-supplied tenant/device fields are not accepted in the body. The API has no chart-read or approval operation; browser review uses separate staff authentication.
- Power, add, PD, and prism values are decimal **strings**, retaining up to three places. Axis is an integer, 0–180 degrees. Powers use diopters, prism uses prism diopters, and PD uses millimeters. Values are not rounded to quarter-diopter increments or silently transposed.
- Stage is `OBJECTIVE`, `SUBJECTIVE`, or `LENSOMETRY`. Final prescribed correction remains in the prescription workflow.
- At least one of `OD` or `OS` is required. Sphere is required for each supplied eye. Cylinder is optional, but nonzero cylinder requires an axis and must agree with the declared convention. Add is optional. Supported v1 bounds are sphere ±40 D, cylinder ±20 D, add 0–15 D, and binocular PD >0–100 mm; out-of-range imports require format/clinical review rather than truncation.
- Optional eye fields: `visualAcuity: { "notation": "SNELLEN_FT|SNELLEN_M|DECIMAL|LOGMAR|TEXT", "value": "20/20" }`, `prismHorizontal: { "value": "1.5", "base": "IN|OUT" }`, and `prismVertical: { "value": "0.5", "base": "UP|DOWN" }`. Acuity is preserved in its supplied notation, without conversion.
- Optional refraction fields: `distancePdMm`, `nearPdMm`, `notes`, `sourceLocalTime`, and `sourceTimeZone` (valid IANA name). These describe the same measurement set, not per-eye metadata.
- `measuredAt` must include `Z` or an explicit offset, or be `null`. A device-local clock without an established offset is kept in `sourceLocalTime` with `measuredAt: null`. The EHR does not infer a timezone or replace unknown measurement time with receipt time.
- Payloads must be UTF-8 and no larger than 100 KB. This is enforced against actual streamed bytes, including requests without Content-Length.

## CSV adapter

Use `Content-Type: text/csv` with the same authentication headers, or choose Iris CSV v1 in the upload form. One file is one batch with one row per eye, maximum two rows. Common metadata must match across rows. Empty optional cells are omitted; an empty `measuredAt` becomes unknown.

Required columns: `messageId,stage,cylinderConvention,eye,sphere`.

Optional columns:

```text
measuredAt,sourcePatientId,sourcePatientName,sourceBirthDate,
sourceLocalTime,sourceTimeZone,encounterReference,cylinder,axis,add,
vaNotation,vaValue,prismHorizontal,prismHorizontalBase,
prismVertical,prismVerticalBase,distancePdMm,nearPdMm,notes
```

CSV quoting and UTF-8 BOM are supported. Duplicate columns, duplicate eyes, mixed-patient rows, and unknown headers are rejected. Original source downloads use a `.txt` attachment to present untrusted source content as text.

Reference files are in `public/examples/refraction.json` and `public/examples/refraction.csv`, also downloadable from the inbox. The adapter interface is `InstrumentAdapter { id, format, parse(raw): InstrumentEnvelope }` in `src/lib/instruments/adapters.ts`. Future vendor adapters must validate and translate into this envelope; vendor identity must come from registered configuration. A vendor parser may require additional transport/authentication outside this reference adapter registry.

## Receipts, duplicates, and failures

| HTTP status            | Meaning / connector action                                                                                |
| ---------------------- | --------------------------------------------------------------------------------------------------------- |
| 202                    | New valid batch received; retain the returned import ID as acknowledgment                                 |
| 200                    | Same normalized message already received; acknowledgment has the existing import ID                       |
| 401 / 403              | Missing, expired, revoked, disabled, or mismatched connection credentials; stop and correct configuration |
| 409                    | Message ID reused with different normalized content; investigate, do not blindly assign a new ID on retry |
| 422                    | Payload retained as an `ERROR` import; correct its format and resubmit                                    |
| 400 / 413 / 415        | Encoding, size, or media-type problem; correct the submission                                             |
| 503 or network failure | Delivery unconfirmed; retry the identical message with the same ID                                        |

Response body: `{ "importId": "...", "status": "PENDING", "duplicate": false, "errors": [] }`. Credentials only receive submission receipts, not clinical chart content. All deduplication is scoped by practice, connection, and message ID; hashes use stable normalized JSON for valid data. Distinct messages with identical readings are preserved. Concurrent deliveries and reviews are serialized, while encounter version checks protect against signing/save races.

## Credentials and synthetic connector

Create an ingest token on the registered source card. Copy it once into the untracked local `.env` or an appropriate connector secret store; never put it in a URL, command argument, source file, or logs. Only a SHA-256 token hash is stored. Tokens expire after 90 days and can be individually revoked. Disabling a connection revokes its tokens and stops ingestion; historical results remain accessible for clinical review.

Configure these values in your local environment:

```text
APP_MODE=synthetic
IRIS_CONNECTION_ID=practice-meadow-simulator
IRIS_CONNECTOR_TOKEN=<token-created-for-that-connection>
IRIS_INGEST_URL=http://127.0.0.1:3000/api/v1/instrument-results
IRIS_SOURCE_PATIENT_ID=SYNTHETIC-001
```

Keep the EHR running, then:

```sh
# Persist one synthetic result without contacting the server:
npm run instrument:simulate -- --enqueue

# Send queued results; reconnect and run this again after a failure:
npm run instrument:simulate -- --flush

# Enqueue and flush in one invocation:
npm run instrument:simulate
```

Each connection gets a bound queue below `.local/instrument-spool`. Files and directories use owner-only permissions, and publication to the outbox is atomic. The connector keeps the exact message ID, values, and time across retries; deletion requires a confirmed import receipt. Conflicts/validation errors move to a retained `rejected` folder. Authentication/configuration failures leave results queued. It retries transient failures three times with backoff, requires HTTPS except on loopback, and does not follow redirects with credentials.

The reference connector is a single-process synthetic tool, not a production service. Its spool is **not encrypted**; production needs encrypted storage, secret rotation, installation/update management, single-instance/lease enforcement, power-loss durability testing, monitoring, rate limiting, retention/operational policies, and reviewed vendor protocols. Do not put real patient information in this build or queue.

## Verification

Automated tests cover parser precision/laterality/conventions, invalid and ambiguous times, streamed size limits, credential binding/revocation, RLS, duplicate/conflicting/concurrent delivery, explicit clinical review, stale drafts, signed-record integrity, exports, and offline retry/receipt handling. A simulated result validates this pipeline; it does not demonstrate compatibility with any physical phoropter.


## Objective starting points and keratometry (v2)

The original v1 JSON and CSV examples continue to work. v2 adds optional per-eye `keratometry` with `flat` and `steep` meridians, each containing `powerD` (positive decimal string, up to three decimal places, maximum 100 D) and optional `axisDeg` (integer 0–180). Both powers are required when K data is supplied, and flat power cannot exceed steep power. Millimeter curvature values require a vendor adapter with a declared conversion before ingestion; the EHR does not guess units. Sphere remains required for each eye: K-only batches are not supported by this contract.

Examples: `/examples/objective-keratometry.json` and `/examples/objective-keratometry.csv`. CSV v2 requires `schemaVersion=2` on every row and adds `kFlatD`, `kFlatAxis`, `kSteepD`, `kSteepAxis`. CSV without a schemaVersion remains v1. Unknown versions, v1 K data, contradictory cylinder signs, and incomplete K pairs are rejected. Parser identities are `iris-refraction-json@2` and `iris-refraction-csv@2`; previously stored adapter snapshots remain unchanged.

In the import inbox, select **Objective autorefraction + keratometry** in the simulator. The command-line simulator also accepts `IRIS_SIMULATION_STAGE=OBJECTIVE`. Existing simulator behavior defaults to subjective refraction.

Acceptance alone never populates the manifest. The exam shows a readonly objective reference beside the editable manifest. **Use as starting point** opens a field-by-field replacement preview. The clinician selects supplied sphere/cylinder/axis and optional K powers, confirms the convention and replacements, and explicitly copies. Near add and VA are excluded. Blank source fields never become zero or erase a value. Cylinder convention is included with refraction selections; conflicting signs are rejected without transposition. K axes remain visible and preserved in the original reviewed record; this exam's K fields hold powers only.

Copy and undo operations save atomically with encounter versions in the existing append-only, practice-isolated AuditEvent ledger. Evidence contains source identifiers, source snapshots, exact source readings, before/after selected fields, operation IDs, actor, and time. Undo is available only while every copied field is unchanged; saved refinements also prevent a later server-side undo. Reloading retains history and source attribution. Clinical refinements remain editable and are labeled as edits since copying. The immutable original measurement is retained. Evidence is frozen into signed snapshots/PDFs and included as structured `startingPoints` in patient exports and chart Activity changes.

## Reviewed manifest-to-prescription handoff

**New prescription** from an exam opens a patient-bound spectacle draft. **Review exam values** previews selected eyes and optional near add from saved manifest fields, requires an explicitly recorded cylinder convention, and copies only after confirmation. Values remain editable. A separate final review and issue action is required; the handoff never issues automatically or creates contact lens powers.

Issuance validates the practice, patient, source version, spectacle type, review attestation, and cylinder sign while locking the source encounter for the transaction. An exam change requires reloading and reviewing again. The immutable issued prescription snapshot retains the source version/status, source findings, selected eyes, copied values, reviewer, and convention; final issued values remain in the prescription parameters. The prescription page compares copied and issued values. Draft and signed exam sources are labeled explicitly; issuance remains a separate clinician action. Manual prescriptions remain available without a handoff.
