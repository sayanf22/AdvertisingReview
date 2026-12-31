---
inclusion: always
---

# Backend implementation guide (Designtotap)

The backend is built (December 2026): `web/` is one Next.js app with the server code in `web/src/server/**`, a
pg-boss worker in `web/src/worker/**`, migrations in `web/drizzle/`, and the VPS deployment in `deploy/`. Changes
follow these documents; section 0 of the plan lists where the build differs from the original text, and the build
wins there:

- QR claim, approval and permanent binding (primary, wins on conflicts):
  #[[file:web/docs/qr-claim-implementation-plan.md]]
- Platform security, analytics and API contract:
  #[[file:web/docs/security-and-backend-flow.md]]
- Server setup, releases, backups, incidents: `deploy/RUNBOOK.md`.

## Fixed decisions

- Stack: Next.js 16.5 (App Router, Node runtime) + PostgreSQL 19 on the client's Hostinger KVM 2 VPS (Ubuntu 24.04,
  Node.js 26 LTS) behind Nginx. Drizzle ORM, Better Auth (email and password with `disableSignUp: true`, the custom
  `cardAuth` plugin for user sign-in, optional passkeys for console accounts; no two-factor, admin or HIBP plugin),
  `rate-limiter-flexible` (PostgreSQL store), zod, sharp, pg-boss (worker process), **Resend** for email,
  Cloudflare Turnstile.
- There is **no sign-up page** and **no Sell step or card code** (FEAT-0, plan section 0). Users sign up only from a
  card **in stock**: scan → sign-up screen (email, password, name, mobile number required, business name optional) →
  the owner checks the name, phone and email and approves → a 6-digit approval code is emailed → first sign-in with
  email + password + that code (plan section 4). Cards are named by business, or by the person for a personal page;
  the email is the account's main ID; the owner searches by email, phone or name.
- Per-card limits: 3 sign-ups per card, 1 waiting at a time, plus per-IP, per-email and global limits and Turnstile
  (plan section 9). All numbers live in `web/src/server/limits.ts`.
- Users sign in with email + password on `POST /api/auth/sign-in/account` (Argon2id, 15–128 characters, breached
  password check that fails closed, 1-hour single-use reset links, sessions revoked on reset). Console accounts sign in on
  `POST /api/auth/sign-in/email` with email + password (no authenticator, client decision 31 Dec 2026) or a passkey.
  Roles: `users.role = 'owner'` is a **superadmin** (everything, Accounts page, audit log), `'staff'` an **admin**
  (the rest of the console; 403 `superadmin_required` on superadmin routes). At most 2 admins and 2 superadmins and
  always one approved superadmin, enforced by the `console_seat_guard` trigger. The first superadmin comes from
  `npm run owner:create`; admins are invited by email link; a new superadmin needs a code emailed to the acting
  superadmin.
- Sessions: cookie `__Secure-dtt.session_token`, `HttpOnly`, `Secure`, `SameSite=Strict`; users 7 days / 24 h idle,
  owner 2 h / 30 min idle; sensitive owner actions need a password step-up within 10 minutes.
- When the approval code is entered the card is bound to the account permanently (database trigger). Only the owner's "replace damaged card"
  retires a QR, and a retired QR is never reused.
- On first sign-in the user picks a page type: QR Menu (view-only), Personal, Business or Gaadi Hatao.
  QR Menu then asks how to show the menu: **menu photos uploaded one by one (default)** or dishes (name + photo).
  Both are switchable in the editor; storage and upload rules are in `security-and-backend-flow.md` section 6b-1.
- The AI builder lives inside the editor (AI tab), not as a separate page.
- The editor saves a **draft**; **Publish** copies it to the **published** version, and `/p/{slug}` (and every QR scan)
  shows only the published version, rendered on the server, updated within seconds of publishing. Rules in
  `qr-claim-implementation-plan.md` section 11.1.
- QR scans (`/q/{id}`) and NFC taps (`/t/{id}`) are counted server-side with bot/prefetch filtering. Show a metric only
  if it is counted accurately; label approximate ones.
- Owner console stays at `OWNER_BASE` (`/ar-hq`), returns 404 without a console session, and needs email + password or
  a passkey.

## How to work

- Server code goes in `web/src/server/**` (shared by Next.js and the worker; do not import `server-only` there);
  Next-only helpers (`next/headers`, `cookies()`) in `web/src/server/next/**`. Read `config()` lazily, never at module
  top level. Database access only through `withUser` / `withOwner` / `withSystem` / `withPublic`.
- Client modules in `web/src/lib` keep their exported names and result shapes and call the server.
- A schema change: edit `src/server/db/schema.ts`, `npm run db:generate`, commit the SQL; migrations must stay
  compatible with the previous release (rollback is a symlink switch).
- Checks before a change is done (in `web/`, Docker running): `npm run build`, `npm run lint`, `npm run typecheck`,
  `npm run db:up`, `npm test` (vitest projects `unit`, `db`, `api`), `npm run test:e2e` (Playwright). Changes in
  `deploy/`: `powershell -File deploy/test/run.ps1` (Ubuntu 24.04 container check).
- Security rules in `security-first.md` apply to every task.
