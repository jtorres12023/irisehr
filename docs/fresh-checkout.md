# Fresh checkout and seeded demo

The Git repository contains the application, the complete Prisma migration history, and versioned synthetic JSON seed packs with their TypeScript loaders. These reproduce the authored practice, clinical, optical, and operational examples without distributing a database dump. The packs total approximately 176 KB. The database is larger because loaders generate linked history, signed documents, and financial examples through application workflows.

## Prerequisites

Use Node.js 22.12 or newer (verified on 24.3), npm, PostgreSQL 16 client/server binaries (`initdb`, `pg_ctl`, `psql`, `createdb`, `pg_dump`, `pg_restore`) and ripgrep on PATH. The local launcher is a Bash script intended for macOS/Linux. Run it as your normal user; PostgreSQL refuses cluster initialization as root. Port 55432 must be available for the project database, and port 3002 for the demo app.

## Create the demo

```sh
git clone https://github.com/jtorres12023/irisehr.git
cd irisehr
npm ci
npm run db:local
npm run db:generate
npm run demo:prepare
npm run demo:load -- --apply
npm run demo:catalog -- --apply
npm run demo:clinical -- --apply
npm run demo:operations -- --apply
npm run demo:verify
npm run demo:dev
```

Run each command only after the preceding command succeeds. Inspect loader output for `blocked: true` or blockers before continuing. Omitting `--apply` previews a load. The operations loader requires the preceding three packs. `demo:verify` reports integrity and acceptance checks and exits unsuccessfully if verification fails.

`db:local` creates a private local PostgreSQL cluster under `.local/postgres`, installs disposable development roles, creates the source `iris` database, and copies `.env.example` only when `.env` is absent. `demo:prepare` creates and marks the separate `iris_demo` database, deploys all migrations there, and registers its dataset contract. Do not run the basic `db:seed` against `iris_demo`: that seed is for the original application, not the richer demo. You do not need to seed or migrate the source `iris` database to use this demo.

The demo commands derive their connection from the local configuration without changing `.env`. They require synthetic mode, a local PostgreSQL server, the restricted `iris_app` runtime role, and a separate owner connection. The database marker and dataset checks refuse adoption of an unrelated existing database. There is no automatic reset or overwrite of changed records. A replay can intentionally stop after manual edits; preserve that database and inspect the reported differences.

## Log in and review

Open **http://localhost:3002/login** using that exact host. Select Meadow Vision if asked. All seeded staff accounts use `SEED_PASSWORD` from `.env`; the example default is `ChangeMe-Synthetic-2026!`. Changing that variable does not reset existing passwords.

| Account               | Role/person                                             |
| --------------------- | ------------------------------------------------------- |
| `doctor@iris.test`    | Dr. Alex Morgan, optometrist and practice administrator |
| `frontdesk@iris.test` | Taylor Reed, reception and scheduling                   |
| `tech@iris.test`      | Jamie Lee, technician                                   |
| `manager@iris.test`   | Melissa Grant, administrative operations                |

The full [staff account list and practice guide](demo-practice-foundation.md) explains the remaining accounts and permissions. Start with the [role-based sample workflows](demo-acceptance.md). The baseline contains 80 Meadow patients plus four Riverbend patients, ten staff profiles, appointment and exam history, an optical catalog, and connected billing, inventory, staffing, and reporting examples. Calendar examples are frozen around **December 2, 2026**; use the sample-day link/date controls rather than expecting today's queue to be populated.

This is a synthetic local prototype. No real patient records or external notification, payer, payment, or device connections are configured. Locally added UX test patients, bookings, sessions, timestamp review annotations, and other manual changes are not part of the authored baseline. The loaders reconstruct generated records from the packs; they do not reproduce every ID or byte of an existing local database backup.

## Development and persistence

```sh
npm run typecheck
```

This generates Next.js route/ambient types before TypeScript validation. Generated types are not checked into Git. Database and browser tests use their own isolated databases; see the main README before running them.

Stop the app with Ctrl-C. Stop the project database with `pg_ctl -D .local/postgres stop`. Restart with `npm run db:local` and `npm run demo:dev`. Keep `.local` to retain all data, signed files, and private checkpoint receipts. Never commit `.env` or `.local`. `.env.example` contains deliberately disposable local defaults only.

## Troubleshooting startup

If an older checkout prints only “Demo preview could not start,” run `git pull --ff-only` to get the launcher fix. Older launchers require a generated `next-env.d.ts` before the first launch; `npm run typecheck` creates it as a workaround. Current launchers allow Next.js to generate it automatically.

Cloning copies the seed packs, not a running PostgreSQL instance or an already populated database. On each new computer, complete the create-demo sequence above. If setup previously succeeded but PostgreSQL stopped after reboot, run `npm run db:local` before `npm run demo:dev`. If port 3002 is occupied, stop the existing server before starting another one. Startup failures now provide guidance for the failing step without printing database connection strings.
