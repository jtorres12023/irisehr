# Hosted synthetic demo

The VPS deployment uses an HTTPS subdomain rather than a URL subdirectory. The app runs as the unprivileged `node` user in a Docker container, binds only to `127.0.0.1:8790`, and uses the host's existing Caddy reverse proxy and PostgreSQL 16 server. The other applications and virtual hosts are preserved. `APP_MODE=synthetic` remains enforced; this deployment is for fictional demo data only.

## Layout and credentials

- `/etc/iris-ehr/compose.yml`: root-owned service definition, installed from `deploy/compose.yml`.
- `/etc/iris-ehr/runtime.env`: runtime URL, HTTPS origin, and demo display settings. No migration owner or seed password is passed to the web service.
- `/etc/iris-ehr/migration.env`: owner/runtime URLs and a privately generated initial seed password, readable only by root.
- `/srv/iris-ehr/data`: persistent signed files, uploads, and private seed receipts. This directory is mounted at `/app/.local`; no release replaces it.
- `/srv/iris-ehr/backups`: database and file snapshots taken before subsequent migrations. Backups stay on the VPS; configure off-server backup separately.
- `/srv/iris-ehr/current-image`: last healthy immutable image tag.
- PostgreSQL `iris_demo`, owner `iris_owner`, runtime `iris_app`. Runtime has neither superuser nor RLS bypass. CREATEDB is revoked from the migration owner after seed verification. The owner retains BYPASSRLS because existing SECURITY DEFINER timestamp/portal routines execute as their owner across forced-RLS tables. Its credentials remain root-only and are never passed to the web container. This installation must never adopt or overwrite an unrelated database using these reserved names.

The initial staff/portal passwords are randomly generated during provisioning; public README passwords do not work on the VPS. Use the private access record supplied during deployment. APP_ORIGIN must match the exact public HTTPS hostname so cookies and Server Actions work. The hosted presentation flag enables the sample-workflow links without relaxing local demo/test connection guards. The ordinary production Next.js server is used, not `next dev` or the localhost-only `demo:dev` launcher.

## Deployment workflow

`.github/workflows/deploy.yml` builds the image on a GitHub runner, so the 4 GB VPS does not compile the application. The workflow builds images after successful main-branch `Verify clinical core` push runs. Deployment itself runs only when manually requested from Actions → Deploy VPS demo → Run workflow. It only deploys main. Manual deployment does not certify that the full suite passed. Automatic deployment on push is disabled.

The build job can run before server access is provisioned. The deploy job runs only for manual workflow dispatch. Configure the `vps-demo` GitHub environment for main with:

| Setting           | Type                 | Purpose                                            |
| ----------------- | -------------------- | -------------------------------------------------- |
| `VPS_HOST`        | Environment variable | SSH host/IP                                        |
| `DEMO_URL`        | Environment variable | Exact HTTPS origin                                 |
| `VPS_DEPLOY_KEY`  | Environment secret   | Dedicated private SSH deployment key               |
| `VPS_KNOWN_HOSTS` | Environment secret   | Verified server host key, pinned before deployment |

The corresponding public key is installed in root's authorized_keys with `restrict` and a forced `/usr/local/sbin/iris-deploy` command. It cannot open an interactive shell or forward ports. The root-owned helper is installed from `deploy/iris-deploy`; updates to it and Compose require a separate server administration step and are not automatically applied from a deployed image. Revoke the authorized key and delete the Actions secret to disable remote deployment.

Each deployment transfers only its commit-tagged image over SSH, checks its revision label, snapshots existing data, and migrates before replacing the web container. The first install loads and verifies all four authored demo packs. Later releases never replay seeds over user changes. Container readiness checks the database with `SELECT 1`, and the restricted deployment command also checks public HTTPS from the VPS. Cloudflare may challenge GitHub-hosted runner IPs; this check uses the real public HTTPS hostname from the VPS without disabling Cloudflare protection. Startup failure restores the previous web image when one exists. Database migrations are not automatically reversed; review migrations for compatibility and use the pre-migration backup for a separately planned restore if necessary. No volumes or databases are deleted by the helper.

## Administration

```sh
ssh root@YOUR_VPS
IRIS_IMAGE=$(cat /srv/iris-ehr/current-image) docker compose -f /etc/iris-ehr/compose.yml ps
IRIS_IMAGE=$(cat /srv/iris-ehr/current-image) docker compose -f /etc/iris-ehr/compose.yml logs --tail=100 web
curl --fail http://127.0.0.1:8790/api/health
```

The host network is used solely to reach loopback PostgreSQL without changing the existing database listener. Next.js listens on loopback, and Caddy terminates TLS. Application credentials, private data, SSH keys, and backups never enter the image or repository. Runtime memory and container log growth are bounded. No scanner, notification, claim, or payment worker is enabled; uploads retain their normal quarantine behavior.

Initial investigation found existing CI failures in seven browser cases while service tests passed (run 49166928538). These are separate from the deployment smoke checks; automatic deployment remains gated on CI success. Do not describe a manual initial deployment as a passing full regression run.

## Verified instance

Deployed December 13, 2026 at **https://iris.jtdesignidaho.com** using Cloudflare DNS/proxy, Caddy TLS, the existing PostgreSQL 16 service, and a separate Docker web container. [Manual deployment run 49179096172](https://github.com/jtorres12023/irisehr/actions/runs/49179096172) passed both build and deployment jobs. All 81 migrations and four seed packs loaded and passed seed acceptance checks: 84 fictional patients, ten staff profiles, and 191 appointments (190 in the foundation plus one created by the connected operational workflows).

Hosted smoke checks passed for staff sign-in, patient search/chart history, the December 2 sample schedule, patient portal sign-in, and portal clinical documents. The three existing VPS sites continued to return HTTP 200 at their origins. The web container has automatic restart, bounded memory/logs, and no owner URL or seed password. A dedicated deployment key rejected a shell command. Initial failed startup/check attempts were corrected without resetting data. These smoke checks do not replace the existing full-suite CI status described above.
