# Phase 16.1A — isolated environments and demo contract

Implemented December 2, 2026. **Historical A acceptance snapshot:** the environment table and unavailable-load notes below describe the end of A. [16.1B has since populated the demo practice](demo-practice-foundation.md) and added `demo:load` and the localhost:3002 preview; [16.1C](demo-optical-catalog.md) and [16.1D](demo-clinical-stories.md) are also complete; [16.1E](demo-connected-operations.md) is also complete; next is **16.1F**. The original presentation app remains unchanged.

## Preserved baseline and audit

The original local database contained **220 practices, 1,013 patients and 170 tables** before migration 78. Names suggesting test fixtures are classification hints, never evidence of ownership or permission to delete. All existing domain records remain unclaimed and preserved. The baseline includes a transaction-consistent PostgreSQL archive, table counts/content fingerprints and copies/hashes of referenced document files. There were no missing attachments or declared hash mismatches. A temporary restore matched all 170 table fingerprints and was removed after verification.

Private artifacts are under `.local/demo/baselines/2026-12-03T02-49-19-501Z-e94ea7/`. `audit.json` includes per-table/per-practice populations and placeholder-hint counts without patient text excerpts. `baseline.json` inventories the archive/attachment hashes; `restore-verification.json` records the verified restore. These contain local operational metadata and stay ignored. Keep this directory with the local data backup. No reset/restore-over-source command is provided.

## Environment boundaries

| Purpose                  | Database                        | Server                 | Documents                                                    | Behavior                                                |
| ------------------------ | ------------------------------- | ---------------------- | ------------------------------------------------------------ | ------------------------------------------------------- |
| Current presentation     | Existing `.env` target (`iris`) | `127.0.0.1:3000`       | `.local/documents`                                           | Existing records remain available                       |
| Curated demo preparation | `iris_demo`                     | No server/cutover in A | `.local/demo/documents` when explicitly running demo context | Schema and immutable contract only; zero domain records |
| Browser tests            | `iris_e2e`                      | `127.0.0.1:3001`       | `.local/e2e/documents`                                       | Minimal legacy seed plus retained test fixtures         |
| Service/database tests   | `iris_test`                     | None                   | `.local/test/documents`                                      | Retained database fixtures; separate from presentation  |

`npm run test:e2e` derives the target URLs without editing `.env`, verifies local synthetic mode and separate owner/runtime roles, and starts its own server. Port 3001 is never reused. Runtime credentials remain `iris_app` with no superuser/RLS-bypass authority. The runner uses an ephemeral run ID/key; global setup verifies the server's database, marker, run ID and storage context before fixtures execute. Helpers reject invocation outside that managed context; application client creation rejects E2E connections leaving `iris_e2e`. Reserved databases with unknown ownership markers are refused rather than adopted or reset.

Next uses `.next-e2e` for browser-test build output. Its generated root TypeScript references are restored on graceful runner shutdown if they contain only the runner's changes. If a process is forcibly killed, inspect `next-env.d.ts` and `tsconfig.json` for `.next-e2e` references before normal type checks. Do not run a production build concurrently with browser checks. This is local test tooling, not a general security boundary against deliberately rewritten scripts or owner SQL.

## Commands and scope

```sh
npm run demo:audit
npm run demo:baseline
npm run demo:verify-baseline
npm run demo:plan
npm run demo:prepare
npm run demo:check
# Explicitly dated alternative snapshot preview:
npm run demo:plan -- --rolling --anchor=2026-12-09
```

Audit and baseline read the configured source; baseline writes a private archive/attachment copy. Verification restores the latest baseline into a fresh temporary database, compares every table, then drops only that newly created, marked temporary database. Plan prints credential-free deterministic reservations. Prepare creates/migrates only the marked `iris_demo` target and registers the immutable contract; rerunning the same contract is idempotent. Check is read-only: it reports actual datasets, registered rows, changed/missing owned rows and unknown/unclaimed populations. Neither prepare nor check deletes, adopts or refreshes domain data. A failed migration can leave a newly created, marked target for inspection/retry; it never triggers a reset.

`demo/practice-pack.v1.json` is a **contract-only reservation manifest**, not a patient/product import. Reservations do not assert actual ownership. IDs are deterministic within pack version, scenario and snapshot. Changing pack version or anchor creates a distinct snapshot; it does not update an older one. Product source references identify the research scope, and complete variant verification belongs to 16.1C.

Migration 78 adds owner-only immutable `DemoDataset` and `DemoOwnedRecord` metadata, with no runtime table grants. Future loaders must claim exact table/primary-key records with scenario, original row fingerprint and source references atomically with domain creation. They must reject conflicting IDs, preserve changed/missing/unknown records and expose a reviewable dry run. **Loading, refresh, adoption, retirement and reset are not available in A.** They require the relevant later subphase implementations; the prepared contract is not a claim that these operations work today.

## Chronology and historical loader decisions

Frozen snapshots use the declared clinic date, initially December 2, 2026. Rolling previews require an explicit anchor. Neither changes the application clock or rolls existing records forward. All audit/load events retain actual execution time. Current-day overview screens still follow the real clinic date; a frozen dataset may require explicitly selecting its date.

| Evidence                                                | Existing path / constraint                                                    | Later loader requirement                                                                                                       |
| ------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| People, locations, provider hours, appointments         | Legacy seed supports core identities and dated appointments                   | B: idempotent, claimed roster/calendar loader and scoped preview                                                               |
| Draft history and exam findings                         | Normal authorized services available                                          | D: authored scenario content and coherent clinical dates                                                                       |
| Signed exams, addenda, issued prescriptions and release | Immutable snapshots/PDFs; signing/release attribution uses actual action time | D: reviewed historical import adapter if needed; retain actual import provenance and never overwrite signed evidence           |
| Stock, purchasing and optical fulfillment               | Movement/operation ledgers, exact reservations, supported units               | C/E: use ledger services; derive balances, never insert attractive totals                                                      |
| Claims, payments, journals and periods                  | Immutable financial sources and period guards                                 | E: supported service/import adapter with reconciliation; no backdating through a global clock or bypassing closed-period rules |
| Staffing, time and pay                                  | Planned shifts differ from actual punches and reviewed adjustments            | B/E: distinct published plans, recorded attendance and explained corrections                                                   |
| Reports, portal and recalls                             | Source-backed and role/creator scoped; messaging disabled by default          | E: generate from owned sources, preserve consent/release/contact evidence; no delivery activation                              |

See [surface audit and allocation](demo-surface-audit.md) for the module-by-module backlog and [dataset plan](realistic-demo-data.md) for targets and featured stories.
