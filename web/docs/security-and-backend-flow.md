# Designtotap – security and backend flow

The current build is **frontend only**. Accounts, sessions, codes and drafts are demo data in the browser
(`localStorage` and readable cookies), so nothing here is secure yet. This document is the plan the
backend must follow. Stack per the agreement: Next.js + PostgreSQL on the client's VPS.

## Roles

| Role | Who | Can |
|---|---|---|
| Owner (super admin) | The site owner only | Generate card batches (one-time print file with card codes), approve/reject sign-ups, suspend users, see all codes and businesses |
| Shopkeeper (user) | An approved account | Edit only their own profile, see only their own QR |
| Visitor | Anyone scanning | View published profile pages |

Every server handler checks the role **and** ownership (`profile.owner_id = session.user_id`). Hiding a link or a
route in the UI is never the protection.

## 1. Owner console

- Lives at a non-public path (`OWNER_BASE` in `src/lib/brand.ts`, currently `/ar-hq`). It is not linked anywhere and
  not listed in `robots.txt`. Responses carry `X-Robots-Tag: noindex` and `Cache-Control: no-store`.
- Without an owner session, every console route returns **404** (implemented in `src/proxy.ts`), so the console is not
  discoverable. Only the login page answers.
- Login: email + password, then a TOTP code from an authenticator app (mandatory 2FA).
  - Passwords hashed with Argon2id (or bcrypt cost ≥ 12). Never logged.
  - TOTP secret encrypted at rest; one-time recovery codes shown once.
  - 5 failed attempts → 15-minute lock per account and per IP. Generic error messages.
- Recommended extra: IP allowlist or VPN in front of the console path at the reverse proxy.
- Owner sessions: 2 hours, re-auth for sensitive actions (deleting batches, changing owner email).

## 2. Shopkeeper accounts and approval

**Superseded by [qr-claim-implementation-plan.md](qr-claim-implementation-plan.md) sections 4 and 6.** In short:

- There is no sign-up page. New accounts start only from a **sold** card: card code (under the scratch-off panel) →
  email + password + details → owner approval → 6-digit approval code by email → first sign-in. No owner-created logins.
- Sign-in is email + password (Argon2id, 15+ characters, breached-password check); forgot password by a 1-hour email link. The sign-in form answers the same for
  every email; account state is shown only after the right password.
- A card can be set up only after it is marked Sold, and only with its card code (plan section 4).
- Changing a login email is done by the owner only.

## 3. QR setup flow

**Superseded by [qr-claim-implementation-plan.md](qr-claim-implementation-plan.md) sections 2–5**: QR states
`in_stock → sold → claim_pending → approved → active`, an 8-character card code under a scratch-off panel, a 6-digit
approval code emailed after approval, per-card attempt and sign-up limits, `/q` and `/t`
answering 302 to `/p/{slug}`, and a permanent QR-to-account binding enforced by a database trigger.

## 4. Sessions and requests

- Session id in a `__Host-` cookie: `HttpOnly; Secure; SameSite=Lax; Path=/`. Session stored server-side
  (PostgreSQL, Redis later), rotated on login and role change, revoked on suspend.
- The demo cookies in `src/lib/session.ts` are replaced entirely. `src/proxy.ts` keeps doing fast redirects, but
  the real check happens again in every server action / route handler.
- Mutations only through POST server actions or route handlers. CSRF: SameSite cookies + `Origin` header check.
- Validate every input on the server with a schema (zod): lengths, email format, URL scheme (`https:`, `tel:`,
  `mailto:`, WhatsApp only), hex colours, slider ranges 0–100.
- Parameterised queries only (no string-built SQL). App DB user has least privilege (no DDL in production).

## 5. Profile content and uploads

- Text is rendered as text (React escapes it). No HTML from users.
- Logo/photo uploads: max 2 MB, check magic bytes (PNG/JPEG/WebP), re-encode server-side (strips EXIF and
  payloads), store with random file names outside the app directory, serve with `Content-Type` and `nosniff`.
- Links: allow only safe schemes; outbound links get `rel="noopener noreferrer"`.

## 6. AI profile builder (DeepSeek)

- Runs on the server only. The API key stays in an environment variable, never sent to the browser.
- Only signed-in, approved users. Rate limit: e.g. 10 runs per user per day (controls DeepSeek cost).
- SSRF protection for fetched links: `https` only, resolve DNS and block private, loopback and link-local
  ranges, follow at most 3 redirects with the same checks, 5 s timeout, 1 MB body cap.
- AI output is a **draft**. The shopkeeper reviews it before publishing (agreement clause 12.5).

## 6a. Signed-in routing

- A signed-in user opening `/` is redirected to `/dashboard`; the logo inside the dashboard links to `/dashboard`.
- The public site stays reachable on purpose at `/home` (`PUBLIC_HOME` in `src/lib/brand.ts`).
- Implemented in `src/proxy.ts`; the backend keeps the same rule using the real session cookie.

## 6b. Page types and first sign-in

- `accounts.kind` is `menu | personal | business | vehicle`, NULL until the user picks one on first sign-in
  (`/dashboard/start`). While NULL, every dashboard route sends the user to that screen.
- Changing the type later (Account page) resets the draft; ask for confirmation server-side too.
- **Menu** is view-only: categories and items (name, price ≤ 10 chars, description ≤ 80, veg flag). No ordering or payments.
- **Gadi Hatao (vehicle)**: the owner's phone number is **never** sent to the browser.
  - "Call owner" goes through a masked-call / call-relay provider, or a server endpoint that returns a temporary relay number.
  - "WhatsApp owner" and the one-tap alerts are sent by the server (WhatsApp Business API, SMS or email) to the owner.
  - Rate limit alerts per QR and per IP (e.g. 3 per 10 minutes) and add Turnstile/captcha after repeats, so the owner
    cannot be spammed. Store alert counts only, not the sender's phone.

## 6b-1. QR Menu content (menu photos or dishes)

A QR Menu page has a `menu_mode`, picked during first sign-in and switchable in the editor:

| Mode | Default | What the owner adds | What visitors see |
|---|---|---|---|
| `pages` | **yes** | Photos of the printed menu, added one by one, in order (max 12), each with an optional name | Page chips, pages stacked full width, tap to zoom |
| `dishes` | no | Dishes grouped in categories: name + photo (required), price and veg mark optional (max 15 categories × 60 dishes) | Dish list or dish cards with photos |

Both lists are kept when switching, so changing mode never deletes work. Backend rules:

- **Storage**: table `media` (`id uuid, owner_id, kind (logo|bg|gallery|menu_page|dish), path, width, height, bytes, sha256, created_at`).
  `profiles.data` stores media ids only, never file paths or URLs from the client.
- **Upload** (`POST /api/me/media`, multipart, session + ownership): accept PNG/JPEG/WebP by magic bytes only; reject
  anything else (including PDF, SVG, HEIC renamed). Input cap 8 MB; re-encode with `sharp` to WebP, strip metadata,
  rotate by EXIF, cap the long side (menu page 2000 px, dish 800 px, logo 512 px, background 1600 px). Store under a
  random name outside the app directory; serve from `/media/{id}.webp` with `Content-Type: image/webp`,
  `X-Content-Type-Options: nosniff`, long cache.
- **Limits**: 20 uploads per hour per user, 50 MB stored per user, 12 menu pages, 900 dishes. Over the limit → 429 or
  a clear "limit reached" message.
- **Order and edits**: `PUT /api/me/profile` sends the ordered list of media ids; the server checks every id belongs to the
  user before saving. Deleting a page or dish deletes its file in a background job.
- **Validation** (zod): page name ≤ 30 chars, dish name ≤ 40, price ≤ 10, category ≤ 30; `menu_mode` in `pages|dishes`.
- **Public page**: only the active mode is rendered; the other list is not sent to visitors.

## 6c. Analytics

- Public pages call `track()` (`src/lib/analytics-track.ts`), switched on with `NEXT_PUBLIC_TRACKING=on`.
  It sends `view` (with source `qr | nfc | link`), `click` (link id and kind) and `alert` (vehicle message) to `POST /api/events`.
- QR source: the `/q/{id}` redirect appends `?s=qr`; NFC cards are written with `?s=nfc`. The server strips it after counting.
- Events table: `profile_id, type, link_id, source, device_class, created_at, visitor_hash`.
  `visitor_hash = HMAC(daily_salt, ip + user_agent)` so unique visitors can be counted without storing IPs.
  Drop raw events after 90 days; keep daily rollups (`profile_id, day, views, visitors, scans, taps, clicks`).
- `POST /api/events` is unauthenticated, so: validate the payload, rate limit per IP, ignore bots by user agent,
  and accept only ids that exist. A user can read **only their own** analytics (`GET /api/me/analytics?days=7|30|90`,
  same shape as `src/lib/analytics.ts`).

## 6d. API contract the frontend is built for

| Frontend module (demo today) | Endpoint |
|---|---|
| `lib/accounts.ts` | `POST /api/auth/email` (send code), `POST /api/auth/verify`, `POST /api/access-requests` |
| `lib/draft.ts` | `GET /api/me/profile` (draft + `has_unpublished_changes`), `PUT /api/me/profile` (draft), `POST /api/me/publish` (draft → published). Rules: [qr-claim-implementation-plan.md](qr-claim-implementation-plan.md) section 11.1 |
| `components/templates/live-profile.tsx` (demo only) | removed; `/p/{slug}` renders `profiles.published` on the server |
| `lib/analytics.ts` | `GET /api/me/analytics?days=` |
| Owner console | `GET/POST /api/owner/users`, `PATCH /api/owner/users/{email}`, `POST /api/owner/batches`, `GET /api/owner/codes` |
| Card set-up (`lib/claims.ts`) | `GET /q/{id}` (redirect), `POST /api/claim/code`, `POST /api/claim/signup`, `POST /api/auth/verify-approval`, owner approve/resend/reject/hold under `/api/owner/*` |

Swapping the demo modules for these calls does not change any screen.

## 7. Platform

- HTTPS only (free SSL), HSTS. Baseline headers are already set in `next.config.ts`:
  HSTS, `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, COOP.
  Add a nonce-based Content-Security-Policy with the backend.
- VPS: firewall (only 80/443 and SSH with keys), SSH password login off, automatic security updates,
  reverse proxy rate limits on `/login`, `/setup/*`, `/forgot-password`, the console path and the AI endpoint.
- Secrets in environment variables or a vault; never in git or logs.
- Audit log table: owner sign-ins, approvals, suspensions, batch generation, QR re-assignment (who, what, when, IP).
- Backups: daily PostgreSQL dumps, encrypted, kept off the server, restore tested.

## Frontend pieces already in place

| Piece | File |
|---|---|
| Route gate: dashboard → login, console → 404 | `src/proxy.ts` |
| Hidden console path, cookie names | `src/lib/brand.ts` |
| Approval states and owner user management | `src/lib/accounts.ts`, `src/components/admin/users-manager.tsx` |
| Email-code sign-in, request access, pending screen | `src/components/flow/access-flow.tsx` |
| Owner password + TOTP screens | `src/components/admin/login-form.tsx` |
| Attempt limits and lock countdown (UI) | `src/components/ui/code-input.tsx` |
| Upload type and size checks (UI) | `src/components/editor/editor.tsx` |
| Security headers | `next.config.ts` |
