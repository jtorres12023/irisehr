#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .local
if [ ! -f .env ]; then cp .env.example .env; fi
if [ ! -f .local/postgres/PG_VERSION ]; then
  printf '%s' iris_local_owner > .local/pg-password
  chmod 600 .local/pg-password
  initdb -D .local/postgres -U iris_owner --auth-local=trust --auth-host=scram-sha-256 --pwfile=.local/pg-password
  rm .local/pg-password
fi
if ! pg_ctl -D .local/postgres status > /dev/null 2>&1; then
  pg_ctl -D .local/postgres -l .local/postgres.log -o "-p 55432 -h 127.0.0.1 -k /tmp" start
fi
if ! psql -h /tmp -p 55432 -U iris_owner -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='iris'" | rg -q 1; then
  createdb -h /tmp -p 55432 -U iris_owner iris
fi
psql -h /tmp -p 55432 -U iris_owner -d iris -v ON_ERROR_STOP=1 <<'SQL'
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'iris_app') THEN
    CREATE ROLE iris_app LOGIN PASSWORD 'iris_local_only' NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;
GRANT CONNECT ON DATABASE iris TO iris_app;
GRANT USAGE ON SCHEMA public TO iris_app;
ALTER DEFAULT PRIVILEGES FOR ROLE iris_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO iris_app;
SQL
echo 'Local synthetic database ready on 127.0.0.1:55432.'
