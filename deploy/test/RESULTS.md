# Deployment check results

Date: 24 December 2026 (UTC), re-run after the December 2026 security review (runtime floors for Node.js and the
Nginx package, `ssl_early_data off`, the image optimizer off, `base-uri 'none'` and an API CSP, the certificate
expiry alert, `web/.npmrc`) and its fix that keeps card scans working past the unknown page address limit.
Host: Windows 11 + Docker Desktop 29.8.1. Commit under test (`release-a`): `18b1bed`;
`release-b` is an empty child commit made in a temporary clone for the release/rollback test. The deploy scripts
under test are the ones in this folder's parent (`deploy/`).

Command:

```powershell
powershell -File deploy/test/run.ps1          # exit code 0
```

Result: **131 passed, 0 failed** (5.5 min; on `6092796` also 131 of 131, 8.7 min). The run on `0e65cb3` passed
128 and failed the 3 certificate-expiry checks: `kill-restart` had used up systemd's start limit for the uptime unit,
so the check now clears it first (`6092796`). The earlier run on `5011930` passed 116 of 116. Final re-run on 25 December
2026 with `release-a` = `c80a68b` (only this file changed after `18b1bed`): 131 passed, 0 failed (9.3 min), ZAP baseline
no high-risk alert (the same 10 alert types), `npm audit --omit=dev` 0 critical, 0 high, 8 moderate. Raw output: `deploy/test/out/`
(git-ignored): `results.txt`, one log per step, `zap-report.{html,json,md}`, `npm-audit.json`.
Re-run on 27 December 2026 with `release-a` = `0ceb6ad` (several cards per shop, legal pages, and `release.sh`
stopping a production release while `web/src/lib/legal.ts` is empty unless `ALLOW_MISSING_LEGAL=1`): **132 passed, 0 failed**
(6.3 min). The new `[legal]` check finds the release's warning in `release-a.log`; both releases run with the flag.
ZAP baseline: no high-risk alert (10 alert types); `npm audit --omit=dev`: 0 critical, 0 high, 8 moderate.
Re-run on 31 December 2026 with `release-a` = `2649ce0` (media in R2, the image copy in the backup, the media copy
command): **142 passed, 0 failed** (6.8 min), ZAP no high-risk alert (10 alert types), `npm audit --omit=dev` 0 critical,
0 high, 11 moderate.
Re-run on 31 December 2026 with `release-a` = `42a2870` and the disk changes in `deploy/` (devDependencies pruned
from each release, 3 releases kept, the npm cache cap, the disk alert): **176 passed, 0 failed** (7.9 min), ZAP no
high-risk alert (9 alert types), `npm audit --omit=dev` 0 critical, 0 high, 11 moderate. The first try of that run
failed 3 checks because `vitest`, `drizzle-kit` and `@playwright/test` stay after `npm prune --omit=dev`: dependencies
list them as (optional) peers, so the lockfile does not mark them dev. The check now reads the lockfile's flags.

## What runs

1. `shellcheck -x` on every script (`koalaman/shellcheck-alpine:stable`) and an LF line-ending check.
2. A git bundle with `release-a` and `release-b`, built in a temporary clone (the worktree is not touched).
3. A disposable container from `deploy/test/Dockerfile` (`ubuntu:24.04` + systemd as PID 1, `--privileged
   --cgroupns=host`), host name `designtotap.test` → 127.0.0.1.
4. `setup-server.sh` the way RUNBOOK step 5 runs it (from `~/designtotap`: `bash ./deploy/setup-server.sh`) with
   `DOMAIN=designtotap.test TLS_MODE=selfsigned ADMIN_USER=deploy ALLOW_UFW_FAILURE=1`, run
   **twice** (the second run must succeed and keep every secret).
5. Test values for the keys a real server gets from Resend, Cloudflare and the owner (not Cloudflare's test keys,
   which production refuses), and a local stand-in for the Resend HTTP API (`resend-stub.mjs`, only reachable inside
   the container).
6. `designtotap-release release-a` (clone, `npm ci`, `next build`, environment check, migrations, switch, restart,
   health check), then `designtotap-owner-create --non-interactive`.
7. The assertions below, then `designtotap-release release-b`, `designtotap-rollback`, OWASP ZAP baseline and
   `npm audit --omit=dev`.

## Checks (plan item F2)

| Check | Result |
|---|---|
| shellcheck clean, LF endings | pass |
| `setup-server.sh` first run (193 s) and second run (17 s, idempotent) | pass |
| SSH: `permitrootlogin no`, `passwordauthentication no` (admin user with key present); fail2ban active with the `sshd` jail; unattended upgrades configured | pass |
| Node.js v26.15.1 (NodeSource), PostgreSQL 19.0 (PGDG `19.0-2.pgdg24.04+1`), nginx `1.24.0-2ubuntu7.23` installed; setup and release check the floors in `deploy/lib.sh` (Node.js 26.15.1, nginx 1.24.0-2ubuntu7.23) | pass |
| `ssl_early_data off` in the active Nginx config; the running Nginx master uses the installed binary (not a replaced one) | pass |
| npm 11.21.3 in the release reads `web/.npmrc`: `ignore-scripts=true`, `min-release-age=7`; `npm ci` installed the lockfile as is (it holds `better-auth` 1.7.31, published 6 days before) | pass |
| `release.sh release-a` (65 s): build, `environment ok` (with the now required `RESEND_WEBHOOK_SECRET`), `5 new migration(s) applied`, `release … is live` | pass |
| `current` symlink → the release of `release-a`, `REVISION` matches, healthy | pass |
| Units active: `designtotap-web`, `designtotap-worker`, `nginx`, `postgresql`, backup / restore-test / uptime timers | pass |
| Web and worker run as `designtotap` (not root) | pass |
| Next.js listens on 127.0.0.1:3000 only; PostgreSQL on localhost only; Nginx on 443 | pass |
| `/etc/designtotap/env`, `migrate.env`, `backup-key.txt` are `600 root` | pass |
| Superadmin created non-interactively: exit 0, prints `Superadmin created:` and no `otpauth`; the row is `owner`, approved, email verified, two-factor off (email + password sign-in since console accounts, 31 Dec 2026) | pass |
| `https://designtotap.test/` → 200, HSTS `max-age=63072000`, CSP with nonce, `frame-ancestors 'none'`, `upgrade-insecure-requests`, `base-uri 'none'`, no `'unsafe-eval'` | pass |
| `/api/auth/ok` carries `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'…`; `/_next/image?url=/favicon.ico&w=64&q=75` → 404 (image optimizer off) | pass |
| `Server: nginx` without version, no `X-Powered-By` | pass |
| `http://` → 301 to `https://` | pass |
| TLS 1.1 refused by the server (client allowed it); TLS 1.2 and 1.3 accepted; HTTP/2 negotiated; brotli on, also for a browser's `Accept-Encoding: gzip, deflate, br, zstd` on `/` and a `/_next/static` script (nginx clears the header toward Next.js) | pass |
| TLS handshake refused for an unknown host name (`ssl_reject_handshake`) | pass |
| `/q/<unknown id>` → 302 to `https://designtotap.test/setup/<id>`, `no-store`; `X-Forwarded-Host` / `X-Forwarded-For` ignored | pass |
| Nginx scan limit (zones keyed on `$dtt_client`: IPv4 address or IPv6 /64): 200 rapid `/q/` requests from one IP → 35 × 302, 165 × 429 (120/min, burst 30), Nginx's own 429 body with `Retry-After: 60`; another IP unaffected | pass |
| `systemctl kill -s SIGKILL designtotap-web` → restarted by systemd (`NRestarts` 0 → 1); the uptime check failed 3 times meanwhile and sent **exactly one** alert to `ALERT_EMAIL` through the Resend API stub (with the API key in the header); state reset after recovery | pass |
| Certificate expiry alert: with `CERT_WARN_DAYS=40` the 30-day self-signed certificate counts as expiring → **one** email to `ALERT_EMAIL` over 2 checks, remembered per certificate; with the default 14 days no email and the marker is cleared | pass |
| `designtotap-backup.service` → `designtotap-<time>.tar.age` (292 KB), starts with `age-encryption.org/v1`, `600 root`, not readable as plain tar | pass |
| Backup with `MEDIA_STORAGE=r2`: fails and names `BACKUP_MEDIA_RCLONE_REMOTE` while it is empty; with it set, new images are copied to `<off-server>/media` (local folders stand in for both rclone remotes) | pass |
| `designtotap-media-to-r2` (run_app as `designtotap`): `--dry-run` without R2 values exits 2 and names the four variables; an unknown option exits 2 with the usage line | pass |
| `designtotap-restore-test.service` → `restore test passed: 5 migrations, …`; scratch database dropped | pass |
| Pruned release: the 7 devDependencies the lockfile marks dev are gone (`@playwright/test`, `@types/node`, `@types/pg`, `@types/react`, `drizzle-kit`, `vitest`, `wrangler` stay as peers of dependencies); `.next/cache` empty; release 1.3 GB (`node_modules` 1.2 GB, `.next` 56 MB); web and worker run with 0 restarts and no missing module; 12 of 12 migrations applied and `db:migrate` runs again from it; owner:create and the media tool run from it; npm cache 337 MB | pass |
| Disk alert (a 10 MB tmpfs as `DISK_ALERT_PATH`): at 81% **one** email to `ALERT_EMAIL` over 2 checks, at 91% one more, the level forgotten when empty again (no email) | pass |
| `release.sh release-b` with 3 older releases present: 3 kept (release-b current, release-a previous, the newest older one), the 2 oldest removed, release-a's `.next/cache` cleared and release-a still complete | pass |
| `release.sh release-b` (backup before migrating, then live) → `rollback.sh` → back on `release-a`, healthy | pass |
| No generated secret, database password or owner password in the journal, the Nginx logs, or the setup/release/owner logs; access log has no query strings | pass |
| `systemd-analyze security`: web and worker "3.0 OK" | info |

## OWASP ZAP baseline

`ghcr.io/zaproxy/zaproxy:stable zap-baseline.py -t https://designtotap.test/` (inside the container's network
namespace). **No FAIL, no high-risk alert.** Warnings and how each is handled:

| Alert (ZAP id) | Risk | Where | Handling |
|---|---|---|---|
| CSP: Wildcard Directive (10055) | Medium | every page | ZAP's text: "`worker-src` is not defined". Without it, browsers fall back to `script-src`, which is nonce-only with `'strict-dynamic'`; the app starts no workers. Accepted. Adding `worker-src 'self'` to the CSP in `src/proxy.ts` would silence it. |
| CSP: style-src unsafe-inline (10055) | Medium | every page | Known and accepted (plan D11): every template renders `style="--t-…"` attributes. Scripts stay nonce-only, so this allows no script execution. |
| Cross-Origin-Embedder-Policy missing (90004) | Low | `/`, `/login` | Not set on purpose: COEP `require-corp` would block the Turnstile iframe. COOP `same-origin` is set. Accepted. |
| Cross-Origin-Resource-Policy missing (90004) | Low | pages, `/_next/static`, favicon | Public static assets; `/media/*` already sends CORP `same-site`. Accepted. |
| Content-Type Header Missing (10019) | Info | `/dashboard` (307 to `/login`), `/setup/` | Empty redirect bodies. No action. |
| Non-Storable / Storable / Re-examine Cache-control (10049, 10015) | Info | pages `no-store`, `/_next/static` immutable | Intended: pages carry a per-request nonce and must not be cached; hashed assets are cached for a year. |
| Modern Web Application (10109) | Info | landing, templates | Informational. |

## npm audit

`npm audit --omit=dev` in `web/`: **0 critical, 0 high**, 8 moderate. The moderate ones are the ones recorded in
phase A: esbuild ≤ 0.24.2 through `drizzle-kit`/`@esbuild-kit` (dev server CORS issue; drizzle-kit runs only on a
developer machine) and `terser` through `@opennextjs/cloudflare` → `@opennextjs/aws` (the Cloudflare demo build,
not used on the VPS). The only fixes are breaking downgrades; left as is and re-checked before go-live (RUNBOOK 18).

## Cloudflare Workers demo build (plan item F5)

Command (on a copy of `web/` and `wrangler.jsonc`, nothing deployed, the config files unchanged):

```powershell
docker run --rm -v "$env:TEMP\dtt-cfbuild:/w" -w /w/web -e NEXT_TELEMETRY_DISABLED=1 node:26 `
  bash -c 'npm ci && npm run cf:build'
```

Result: **builds** (`Worker saved in .open-next/worker.js`, `OpenNext build complete.`, exit 0) on Node v26.15.1.
Re-checked on `7f04316` and again on `5011930` (a `git archive` copy of `web/` and `wrangler.jsonc`): same result and
warnings.
Warnings: "Node.js middleware support is experimental in cloudflare" (the proxy) and 28 "Native addon … is not
supported" lines for `@node-rs/argon2`.

Why the Worker still cannot serve this app, although it builds:

- **No PostgreSQL**: every page and API reads PostgreSQL over TCP through `pg` with an env `DATABASE_URL`; the Worker
  has no database binding, no `/etc/designtotap/env`, and the app's config check refuses to start without its
  secrets.
- **Native modules**: Argon2 (`@node-rs/argon2`, passwords) and sharp (uploads) are native Node addons, which Workers
  cannot load (the warnings above); sign-in, sign-up and uploads would fail.
- **No worker process**: emails (approval codes, reset links), batch generation, print files and clean-ups run in
  the pg-boss worker, which needs a long-running process.
- **No disk**: uploaded media is stored in `MEDIA_DIR`.

So a push to `main` still triggers Cloudflare Workers Builds, which would build and deploy a Worker whose pages fail
at runtime (plan open point). Production is the VPS.

## Not verifiable here (container-only limitations)

| Item | Why | Where it is checked |
|---|---|---|
| Real Let's Encrypt certificate, SSL Labs grade | no public DNS for the container; `TLS_MODE=selfsigned` was used | RUNBOOK 18 rows 1–3 |
| Real DNS, SPF/DKIM/DMARC, Resend delivery and free-plan limits | no domain and no Resend key; the Resend API was a local stub | RUNBOOK 6, 18 row 5 |
| Real Turnstile widget and siteverify | no Turnstile keys; no check solved a challenge here (the API test suite uses Cloudflare's test secret against a stub) | RUNBOOK 7, 18 rows 5, 8 |
| UFW | `ufw --force enable` reported `Status: active`, but in a privileged container it changes the container's network namespace only; the real kernel firewall of the VPS is not tested | RUNBOOK 18 row 20 |
| SSH from outside, fail2ban bans | sshd config is checked (`sshd -T`); no external SSH client connected | RUNBOOK 4, 18 row 20 |
| Off-server backup copy to Cloudflare R2 (rclone, bucket lock) | no bucket; `BACKUP_RCLONE_REMOTE` was empty (the backup logs a warning). Required before go-live | RUNBOOK 13, 18 row 15 |
| Real Resend webhook deliveries and quota 429s | no Resend account; the signature check, idempotency, suppression and quota pause are covered by `tests/unit/email-delivery.test.ts`, `tests/db/email-worker.test.ts` and `tests/api/webhook.test.ts` | RUNBOOK 6, 18 row 22 |
| Reboot persistence | the container was not rebooted; units are `enabled` | RUNBOOK 16 |
| External ZAP scan with the real domain | ZAP ran inside the container's network | RUNBOOK 18 row 16 |
| `next build` needs Google Fonts | `next/font` downloads Poppins at build time; one run failed on a network blip, so `release.sh` now retries the build once | — |
