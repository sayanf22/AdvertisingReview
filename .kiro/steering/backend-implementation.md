---
inclusion: always
---

# Backend implementation guide (Designtotap)

The frontend in `web/` runs on demo data. When building the backend, implement these documents without waiting to be
asked. They are the agreed plan:

- QR claim, approval and permanent binding (primary, wins on conflicts):
  #[[file:web/docs/qr-claim-implementation-plan.md]]
- Platform security, analytics and API contract:
  #[[file:web/docs/security-and-backend-flow.md]]

## Fixed decisions

- Stack: Next.js 16 (App Router, Node runtime) + PostgreSQL on the client's VPS behind Nginx. Drizzle ORM, Better Auth
  (email OTP with `disableSignUp: true`, two-factor, passkey), `rate-limiter-flexible` (PostgreSQL store), zod, sharp,
  pg-boss, Nodemailer with the client's SMTP, Cloudflare Turnstile.
- There is **no sign-up page**. Users sign up only from a **sold** card: scan → enter the card code printed under the
  scratch-off panel → sign-up screen (email, password, name, business, phone) → owner approves → a 6-digit approval
  code is emailed → first sign-in with email + password + that code (plan section 4).
- Per-card limits: 5 wrong card codes → 30-minute lock, 10 → On hold, 3 sign-ups per card, 1 waiting at a time, plus
  per-IP limits and Turnstile (plan section 9).
- Users sign in with email + password: Better Auth `emailAndPassword` with `disableSignUp`, Argon2id, 15–128
  characters, Have I Been Pwned, 1-hour single-use reset links, sessions revoked on reset (plan section 6).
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
- Owner console stays at `OWNER_BASE` (`/ar-hq`), returns 404 without an owner session, and needs password + TOTP or
  passkey.

## How to work

- Replace the demo modules in `web/src/lib` (`accounts.ts`, `draft.ts`, `analytics.ts`, `codes.ts`, `session.ts`) with
  server calls of the same shape, so screens do not change.
- Follow the build order and the security test list in the plan. Each phase ends with its check.
- Security rules in `security-first.md` apply to every task.
