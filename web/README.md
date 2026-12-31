# Desintotap – web app

NFC & QR page platform, built by WhyCreatives. Next.js 16.5 (App Router) with the backend in the same app:
route handlers and server components on PostgreSQL 19 (Drizzle, Row-Level Security), Better Auth sessions, and a
pg-boss worker for email (Resend), batch generation and clean-ups.

- How cards, sign-up, approval and binding work: [docs/qr-claim-implementation-plan.md](docs/qr-claim-implementation-plan.md)
  (section 0 lists what was built and where it differs from the plan).
- Platform security and the API contract: [docs/security-and-backend-flow.md](docs/security-and-backend-flow.md).
- Production server (Hostinger KVM 2, Ubuntu 24.04): [../deploy/RUNBOOK.md](../deploy/RUNBOOK.md).
- Steering rules for agents: `../.kiro/steering/`.

## Local setup

Needs Node.js 22.12 or newer (production runs Node 26) and Docker Desktop (for PostgreSQL).

```bash
npm ci
cp .env.example .env          # local defaults; secrets marked "insecure" are refused in production
npm run db:up                 # postgres:19 on 127.0.0.1:54329 (tmpfs) + roles dtt_migrator / dtt_app
npm run db:migrate            # migrations + pg-boss schema, as dtt_migrator
npm run owner:create -- --email you@example.com   # asks for a password, creates a superadmin
npm run dev                   # http://localhost:3000
npm run worker                # second terminal: emails, batches, clean-ups
```

With `EMAIL_TRANSPORT=capture` (the default in `.env.example`) emails are written as JSON lines to `.mail/` instead of
being sent; that is where approval codes and reset links show up locally. Turnstile uses Cloudflare's test keys,
which always pass. Owner console: `http://localhost:3000/ar-hq/login` (email + password).

There are no demo accounts. A shopkeeper account starts from a card: create a batch in the console, download the
print file, mark the batch in stock, open `/q/<card id>` and sign up (email, password, name, mobile number),
approve the sign-up in the console, then sign in on `/login` with the approval code from `.mail/`.

`.env.example` lists every variable the app reads. In production the values live in `/etc/designtotap/env` (see
`../deploy/env.example`).

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` / `npm run build` / `npm start` | Next.js dev server, production build, production server |
| `npm run worker` | pg-boss worker (`src/worker/main.ts`) |
| `npm run lint`, `npm run typecheck` | ESLint, `tsc --noEmit` |
| `npm run db:up` | local PostgreSQL container and roles (`docker-compose.yml`, `scripts/dev-db.ts`) |
| `npm run db:generate` | new migration from `src/server/db/schema.ts` (drizzle-kit) |
| `npm run db:migrate` | apply migrations as `dtt_migrator` (`MIGRATOR_DATABASE_URL`) |
| `npm run owner:create -- --email <e> [--name <n>]` | create a superadmin (email + password; refused when 2 exist) |
| `npm test` | vitest: `unit`, `db` and `api` projects (real PostgreSQL, real `next build` + `next start` on :3100) |
| `npm run test:e2e` | Playwright (Chromium) against the production build, PostgreSQL and the worker |

Tests do not read `.env`: they create their own database and roles per run, capture email to a temporary folder, and
answer Turnstile and Have I Been Pwned from a local stub, so they need Docker but no network keys.
On Windows PowerShell, pass project flags as `npx vitest run --project api` (npm drops the `--`).
`KEEP_TEST_LOGS=1` keeps the server, worker and email logs of a run; `SKIP_BUILD=1` reuses the last test build.

## Page types (picked on first sign-in)

| Type | Templates (4 each) | Sections |
|---|---|---|
| QR Menu (view only) | Classic menu, Bistro, Café cards, Street food | Header, Menu (photos of the menu by default, or dishes with photos), Note, Buttons |
| Personal | Minimal, Midnight, Studio, Glow | Header, Save contact, About, Buttons |
| Business | Classic, Bold grid, Gallery, Glow | Header, Photos, Buttons, About |
| Gaadi Hatao (car, Hinglish) | Road sign, Clean, Number plate, Night | Header (plate, car model, owner's name and number with a Call driver button), Alerts (one-tap, emailed to the owner), Buttons, Note |

Template presets: `src/lib/templates.ts`. Layouts: `src/components/templates/*`.

## Routes

| Area | Route | Screen |
|---|---|---|
| Public | `/` (or `/home` when signed in) | Landing |
| | `/templates` | Studio: page type → template → palette → fine-tune |
| | `/p/[slug]` | Public page from the published version, rendered on the server |
| | `/q/[id]`, `/t/[id]` | QR scan, NFC tap: 302 to the page, or to `/setup/[id]` |
| | `/setup/[id]` | Card state screen; a card in stock shows the sign-up (email, password, name, mobile number, business name) → waiting for approval |
| | `/login` | Email + password sign-in; the first sign-in after approval asks for the 6-digit approval code. No sign-up here |
| | `/forgot-password`, `/reset-password` | Reset link by email (1 hour, single use) |
| User | `/dashboard/start` | First sign-in: page type, menu style (QR Menu only) and template |
| | `/dashboard` | Home: 7-day stats, page, setup checklist, QR |
| | `/dashboard/editor` | Content, Design and AI pre-fill; autosaves the draft, Publish makes it live |
| | `/dashboard/analytics` | Views, QR scans, NFC taps, clicks per button, sources, hours, devices |
| | `/dashboard/qr`, `/dashboard/account` | My QR (PNG/SVG, NFC link), account, page type, change password |
| Owner (hidden) | `/ar-hq/login`, `/ar-hq/forgot-password`, `/ar-hq/reset-password`, `/ar-hq/*` | Email + password or passkey; superadmins and up to 2 admins (Accounts, `/ar-hq/accept-invite` for invite links); sign-ups and approvals, batches (print file, in stock), codes (release, replace), businesses, Security (passkeys, sign out everywhere) |

Signed-in users opening `/` go to their dashboard. The owner console answers 404 without an owner session.

## Cloudflare Workers demo

`../wrangler.jsonc`, `wrangler.jsonc` and `open-next.config.ts` are the old frontend demo deploy (OpenNext,
`npm run cf:build`) and are kept unchanged. The Worker cannot run this backend: it has no PostgreSQL, and the
backend needs native Node modules (sharp, Argon2) and a long-running worker. Production is the VPS. Whether
`cf:build` still builds is recorded in `../deploy/test/RESULTS.md`.
