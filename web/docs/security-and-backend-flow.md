# Desintotap – security and backend flow

The backend is built (22 December 2026): Next.js 16.5 route handlers and server components, PostgreSQL 19 with
Row-Level Security, a pg-boss worker, Better Auth sessions, all on the client's VPS behind Nginx
([`deploy/RUNBOOK.md`](../../deploy/RUNBOOK.md)). Nothing security-relevant lives in the browser: no accounts, codes,
drafts or sessions in `localStorage`, no readable cookies. For QR codes, claiming and approval,
[qr-claim-implementation-plan.md](qr-claim-implementation-plan.md) wins where the two documents differ; its section 0
lists where the build differs from the original plan.

## Roles

| Role | Who | Can |
|---|---|---|
| Superadmin (`users.role = 'owner'`) | The site owner: the first one created from the server command line, up to 2 in total (a second one is added on the Accounts page with a code emailed to the superadmin adding it) | Everything an admin can, plus the Accounts page (add, disable, enable, remove admins and superadmins) and the audit log |
| Admin (`users.role = 'staff'`, since 31 Dec 2026) | Up to 2 people the superadmin invites by email | Generate card batches (print file with the card fronts), put batches in stock, check and approve/reject/hold sign-ups, suspend accounts, release, replace and switch off cards, make more cards for a shop, see platform and per-shop traffic, erase an account that asked for it, find shops by email, phone or name. Not: Accounts, the audit log (403 `superadmin_required`) |
| Shopkeeper (user) | An activated account | Edit only their own page, see only their own QR and analytics |
| Visitor | Anyone scanning | View published pages, send Gaadi Hatao alerts (emailed to the car owner), call a Gaadi Hatao owner |

Every server handler checks the session, the role **and** ownership (the user id always comes from the session,
never from the request), and PostgreSQL RLS enforces it again. Hiding a link or a route in the UI is never the
protection; `src/proxy.ts` only does fast redirects.

## 1. Owner console

- Lives at a non-public path (`OWNER_BASE` in `src/lib/brand.ts`, `/ar-hq`). Not linked anywhere and not listed in
  `robots.txt`. Responses carry `X-Robots-Tag: noindex` and `Cache-Control: no-store`.
- Without a console session (superadmin or admin) every console page and every `/api/owner/*` endpoint answers
  **404**, also for a signed-in user (checked in the console layout and in every handler). Only the login,
  forgot-password, reset-password and accept-invite pages answer. Superadmin-only routes (`/api/owner/admins/**`,
  `/api/owner/superadmins/**`, `/api/owner/audit`, `/ar-hq/accounts`) answer 403 `superadmin_required` to an admin.
- Login (since 31 Dec 2026, client decision): Turnstile, then email + password (`POST /api/auth/sign-in/email`), or a
  passkey. No authenticator code: the `twoFactor` plugin is removed and `/api/auth/two-factor/*` answers 404. The
  trade-off is written down in `deploy/RUNBOOK.md` section 10.
  - Passwords 15–128 characters, checked against breached lists (fails closed), hashed with Argon2id (m = 19 MiB,
    t = 2, p = 1). Never logged.
  - 5 failures per 15 min per IP; 10 per hour per account lock it for 1 hour and email the account. Generic errors
    and one password hash on every path. A new session id on every sign-in.
  - A sign-in from a new device emails that account; a password change or reset sends `owner_password_changed`.
- Accounts (superadmin only): at most **2 admins** and **2 superadmins**, and always one approved superadmin, enforced
  by the PostgreSQL trigger `console_seat_guard` (advisory lock, so parallel requests can't pass the cap; the app role
  can only read `console_settings`). Admins are invited by a set-password link (24 h, single use, keyed hash, removed
  from the address bar, `no-referrer`, no session). A new superadmin, invited or promoted, needs a 6-digit code emailed
  to the acting superadmin (10 min, 5 tries, single use, bound to the session and the stored request), and so do
  disabling, removing and demoting another superadmin; that account and every active superadmin are then emailed. Disable and
  remove end the account's sessions in the same transaction. Every change is audited (`console.*`).
- Optional extra: an IP allowlist for `/ar-hq` and `/api/owner/` in Nginx (commented block in
  `deploy/nginx/designtotap.conf`).
- Console sessions: 7 days on the signed-in device. Generate batch, approve, resend code, cancel approval, export,
  replace card, more cards (reprint, new cards, add from stock), erase and adding a passkey need a **step-up** (the print file doesn't: it holds nothing secret), and so do the account changes on the Accounts page: the password
  again within the last 10 minutes (`POST /api/owner/step-up {password}`; 5 per 15 min per IP, 10 wrong per hour per
  account refuse it for 1 hour and email the account). The Security page has *Change password*, passkeys and *Sign out
  everywhere*.
- Every owner action writes the insert-only `audit_log` (no update or delete, enforced by triggers and grants).

## 2. Shopkeeper accounts and approval

As built, per [qr-claim-implementation-plan.md](qr-claim-implementation-plan.md) sections 4 and 6:

- There is no sign-up page. New accounts start only from a card **in stock**: scan → sign-up form (email, password,
  name, mobile number, business name; empty for a personal page) → the owner checks the person and approves →
  6-digit approval code by email → first sign-in. No owner-created logins. Cards are normal printed cards: no card
  code, no scratch panel, no sale step (FEAT-0).
- The mobile number is required (an Indian mobile, stored as E.164, `+91` and 10 digits starting 6–9).
- A card is named after its business, or after the person for a personal page (or when no business name was
  given). The account's email is its main ID: it is shown wherever a card or shop appears, and the owner can search
  Users, Codes and Live pages by email, phone number or name.
- Sign-in is email + password on `POST /api/auth/sign-in/account` (Argon2id, 15–128 characters, breached-password
  check that fails closed); forgot password by a 1-hour, single-use email link. The sign-in form answers the same for
  every email (body and timing); account state is shown only after the right password.
- A card can be set up only while it is In stock (the owner marks a printed batch in stock).
- Changing a login email is not offered (Better Auth's `change-email` is disabled). If an approved buyer mistyped
  the email or forgot the password before the first sign-in, the owner uses **Cancel approval** (step-up): the account
  is deleted, the emailed code stops working, and the card goes back In stock (On hold after its last sign-up) so the
  person signs up again from the card.

### 2.1 Trade-off: owner approval is the gate (FEAT-0)

Without a card code, **anyone who scans a card that is in stock can send a sign-up request** for it, for example
someone who photographs a card on the shelf. Nothing goes live and no card is bound until the owner approves, so the
owner must check the person before approving: the approval screen shows the name, the mobile number (tap to call),
the email, the card ID and batch, when the request was sent, the device, and how many requests the card has had.
Call the number if anything looks wrong. A wrong request is rejected and the card goes back In stock; *Hold card*
blocks a card that looks targeted.

The other controls stay as they were:

- one waiting request per card (card `claim_pending`, unique index on open claims), and 3 requests per card in total,
  then the card goes On hold until the owner releases it;
- Turnstile on every request, 5 per hour and 20 per day per network, 3 per email per day (over it: the same answer,
  nothing recorded), and the global sign-up circuit (100 per hour, then Turnstile is forced and the owner is emailed);
- the same answer and timing (at least 1.2 s) for a new email and one that already has an account; the card's answer
  (unknown, not in stock, being set up, on hold) is the same text for all and doesn't depend on the email;
- approval needs the owner's step-up (password); the 6-digit approval code is emailed, works only after the right password,
  for 7 days and 5 tries;
- the permanent binding trigger (`qr_binding_guard`).

What is weaker than before, and accepted: a stranger can use up a card's 3 requests (the card then goes On hold and
the owner is emailed), or keep a card "being set up" until the owner rejects the request. Both cost the stranger
Turnstile checks and per-network requests, and the owner sees every one. Reading the card's /setup screen after a
request also tells whether the email already had an account (the card stays In stock instead of "being set up"). Before
FEAT-0 this needed the code under the scratch panel of a card bought at the counter; now anyone who has seen an in-stock
card's QR (a photo of the shelf is enough) can try it. It stays slow and visible: Turnstile and the per-network limits
apply to every try, a card allows 3 requests and then goes On hold (the owner is emailed), and every try with a new
email leaves a waiting request in the owner's Users list. Making both paths look alike would need a placeholder request
the owner has to reject for every try with an existing email; we accept the signal instead.

## 3. QR setup flow

As built, per [qr-claim-implementation-plan.md](qr-claim-implementation-plan.md) sections 2–5 and its section 0
(FEAT-0): card states `generated → in_stock → claim_pending → approved → active` (plus `held`, `suspended`,
`retired`; `sold` is legacy and works like `in_stock`), no card code, a 6-digit approval code emailed after approval,
per-card sign-up limits on the card row, `/q` and `/t` answering 302, and a permanent QR-to-account binding enforced
by a database trigger.

## 4. Sessions and requests

- Better Auth sessions stored in PostgreSQL. Cookie `__Secure-dtt.session_token` in production
  (`dtt.session_token` on http in tests): `HttpOnly; Secure; SameSite=Strict; Path=/`. Users stay signed in for 30
  days, the owner for 7 (client's choice; longer than NIST SP 800-63B-4 suggests, which is why sensitive owner
  actions keep the password step-up). A new session id on every sign-in.
- Other cookies: `__Host-dtt_pv` (15-minute pending verification before the approval code),
  `dtt_src`
  (60 s, `Path=/api/events`, scan source for the view beacon). All `HttpOnly`.
- Sessions are re-checked on every page load and request (`getSession` wrapper: status, idle time, role), and revoked
  on suspend, password reset (all) and password change (all others).
- Mutations only through route handlers: `Origin` must equal `APP_URL` (or `Sec-Fetch-Site: same-origin`), plus
  SameSite=Strict cookies. Bodies are limited in size and validated with strict zod objects (unknown fields → 400).
- Parameterised queries only (Drizzle). The app connects as `dtt_app` (DML only, no `DELETE` on cards, insert-only
  audit log, RLS on user data); migrations run as `dtt_migrator` from a separate env file.
- Client IP = `X-Real-IP` set by Nginx (`TRUST_PROXY=1`); `X-Forwarded-For` is cleared by Nginx and never read.

## 5. Profile content and uploads

- Text is rendered as text (React escapes it). No HTML from users. The profile JSON is validated with one strict
  zod schema (`src/lib/profile-schema.ts`) on save and on publish, with length caps on every field.
- Uploads (`POST /api/me/media`): max 2 MB, magic bytes checked (PNG/JPEG/WebP), re-encoded to WebP with sharp
  (quality 90, see 6b-1; EXIF rotation applied, then all metadata dropped), random uuid names in the media store
  (`MEDIA_DIR` outside the app by default, or a private Cloudflare R2 bucket with `MEDIA_STORAGE=r2`), always served
  by the app from `/media/{uuid}.webp` with `image/webp`, `nosniff` and a sandbox CSP, the same headers for both. The
  R2 keys are server-only environment variables, validated at start (all four or none), never logged and never in
  an error message. `/media` reads only ids with a `media` row (an unknown or erased id never reaches the store),
  and with R2 keeps recently served images in memory (64 MB, checked against the row first, so erasure is still
  immediate). Clean-up and erasure delete from both stores when the R2 values are set (the disk copy after the
  switch, the bucket after a rollback). With R2, the nightly backup copies images to the locked backups bucket
  with a read-only token (RUNBOOK step 20.3); a 31-day lifecycle rule on `media/` makes it copy each live image
  again monthly with a fresh 30-day lock. Root on the VPS holds read/write keys for both buckets, so a take-over
  can delete the images whose copy is between two locks (a day or two a month per image; RUNBOOK step 13).
  20 uploads an hour, 50 MB per user.
- Profile media fields accept only `/media/{uuid}.webp` paths of the user's own uploads (checked on save and publish).
- Links: only `http`, `https`, `tel` and `mailto`; https buttons go through `/go/{slug}/{linkId}`, which redirects only
  to the link stored in the published page; outbound links get `rel="noopener noreferrer"`.

## 6. AI profile builder (DeepSeek)

- Runs on the server only (`POST /api/me/ai-prefill`). The API key stays in an environment variable. Without a key
  the built-in pre-fill runs and nothing leaves the server.
- Only signed-in, activated users; 10 runs per user per day.
- SSRF protection for the website link: https on port 443 only, every DNS answer must be public unicast (private,
  loopback, link-local, metadata, CGNAT, ULA and mapped forms refused), the checked address is pinned for the
  connection, at most 3 redirects with the same checks, 5 s, 1 MB, `text/html` only.
- AI output fills text fields of the draft only (URLs stay as the user typed them). The shopkeeper reviews it before
  publishing (agreement clause 12.5).

## 6a. Signed-in routing

- A signed-in user opening `/` is redirected to `/dashboard`; the logo inside the dashboard links to `/dashboard`.
- The public site stays reachable at `/home` (`PUBLIC_HOME` in `src/lib/brand.ts`).
- `src/proxy.ts` redirects on the presence of the session cookie; the dashboard layout checks the real session on the
  server and sends anyone else to `/login`.

## 6b. Page types and first sign-in

- `users.kind` is `menu | personal | business | vehicle`, NULL until the user picks one on first sign-in
  (`/dashboard/start`, `POST /api/me/onboarding`). While NULL, every dashboard route sends the user to that screen.
- Changing the type later (Account page, `POST /api/me/reset-kind` with `confirm: true`) clears the draft; the live
  page stays until the next publish.
- **Menu** is view-only: categories and items (name, price ≤ 10 chars, description ≤ 80, veg flag). No ordering or payments.
- **Gaadi Hatao (vehicle)**, changed 24 December 2026 at the client's request (this replaces the earlier rule that
  the owner's number is never sent to the browser):
  - **Owner details on the page.** A scan opens a page with the number plate, car model, the owner's name and phone
    number, and a **Call driver** button (`tel:` link). Name and number start as the account's sign-up name and
    phone at onboarding and are edited in the Header section (`vehicle.owner`, `vehicle.phone`; the number must be
    7–15 digits with an optional `+`, spaces, dashes or brackets, checked by the profile schema). They are public
    to anyone with the page address, so vehicle pages are `noindex`. The owner's sign-in email is never on the page.
    There is no switch to hide the number (open question). The starter page has no separate call button any more.
  - **Guessed addresses.** Slugs come from business names, so a script could try names or plates to collect numbers.
    `/p/{slug}`, `/go/{slug}/{linkId}`, `POST /api/alerts/{slug}` and `POST /api/reviews/{slug}` count addresses
    without a live page per network (`LIMITS.pages`, `src/server/scan/unknown-slugs.ts`). After 60 in 10 minutes, until the window ends, that
    network needs a page marker for each address: `/p` shows a Turnstile check for every slug, real or not, and `/go`,
    alerts and star ratings answer 404. **Card scans are exempt**: `/q`, `/t` and `/setup/{id}/open` set the marker
    (HMAC of the slug, the network and an expiry, 1 hour, cookies scoped to `/p/{slug}`, `/go/{slug}`,
    `/api/alerts/{slug}` and `/api/reviews/{slug}`) on their redirect, so a QR scan or NFC tap opens the page, its
    buttons, its alerts and its star rating on any network. A passed check (`POST /api/pages/verify`) sets the
    marker for that one slug and leaves the counter as it is.
  - **Alerts by email.** One-tap alerts go to `POST /api/alerts/{slug}`: 3 per car per network per 10 minutes,
    Turnstile from the 2nd alert, 30 per car per day; only an IP HMAC is stored. Each alert is emailed to the owner's
    sign-in address (`src/server/alerts/delivery.ts`, email kind `vehicle_alert`) on the same encrypted queue and
    Resend worker as approval codes and reset links (section 7). Visitors only pick a message index, so the email
    carries the owner's own preset text, the plate and the time.
  - **Shared Resend quota.** The free plan allows 100 emails a day in total, so alert emails are capped at
    **50 per UTC day across all cars** (`LIMITS.gaadiHatao.emailsPerDay`), which keeps the other half for approval
    codes, reset links and owner emails. The budget is counted per calendar day in UTC, the day Resend's quota
    resets on (00:00 UTC), so a 24-hour window that started the evening before can't add a second 50 to one Resend day. No alert email is queued for an address on the bounce/complaint list or while the
    quota is paused for more than an hour, and the worker drops an alert email older than 1 hour instead of sending
    it late. In those cases the answer is `{ok: true, delivered: false}`, the alert is still counted for the owner's
    analytics, and the page tells the visitor it didn't go and to call the driver.
- **Star rating (Business and QR Menu)**, added at the client's request: a shop can turn on a star rating block
  (`Profile.reviews {enabled, googleUrl}`, follows draft → Publish, off on new pages).
  - **Google review link allowlist** (`src/lib/google-review.ts` `googleReviewUrlAllowed`, checked by the profile
    schema on save and again before the link is handed out): trimmed, parsed with `new URL()`, `https:` only, no
    username, password or port, at most 300 characters, no whitespace or control characters; exact hosts only:
    `g.page` (any path longer than `/`), `search.google.com` (`/local/writereview…` or `/local/reviews…`),
    `www.google.com` (`/maps` or `/maps/…`), `maps.google.com` (`/` or `/maps…`), `maps.app.goo.gl` (`/` + 1-64 of
    `[A-Za-z0-9_-]`). Refused: `http:`, `google.com` without `www`, `goo.gl`, `g.co`, look-alikes such as
    `g.page.evil.example`, userinfo tricks such as `https://evil.example@g.page/…`, and redirectors such as
    `www.google.com/url?q=…`. The link is never in the page HTML (`liveView` blanks it); the browser gets it only
    from the answer to a 4-5 star rating, read from the **published** page.
  - **Endpoint** `POST /api/reviews/{slug}` `{stars, message?, turnstileToken}`: same-origin, strict body (6 KB),
    Turnstile `page_rating` on every rating, 20 per page and visitor hash per 10 minutes (`review_page_visitor`) and
    60 per network per hour (`review_ip`), both consumed before Turnstile. No nginx zone of its own: `/api/reviews/`
    falls under the general zone, like `/api/alerts/`. One rating is stored per page and visitor per minute
    (advisory lock + insert where not exists, so parallel taps count once); bots and prefetch get the normal answer
    and nothing is stored. Pages that aren't live, Business or QR Menu, or have the block off answer 404 and count
    as unknown addresses. 4-5 stars answer `{ok: true, redirect}`; 1-3 stars answer `{ok: true}` with no Google
    link or mention, and may carry a note of up to 500 characters (newlines and tabs only).
  - **Storage** `page_reviews` (RLS like `profiles`): stars, note, time and the daily visitor hash (no IP), deleted
    after 180 days by the `events.purge` job and on erasure. The shop reads them on `GET /api/me/reviews`.
  - **Review gating:** sending only 4-5 star visitors to Google goes against Google's review policy, and Google may
    remove the shop's reviews. Built as the client chose; the editor tells the shop.

## 6b-1. QR Menu content (menu photos or dishes)

A QR Menu page has a `menuMode`, picked during first sign-in and switchable in the editor:

| Mode | Default | What the owner adds | What visitors see |
|---|---|---|---|
| `pages` | **yes** | Photos of the printed menu, added one by one, in order (max 12), each with an optional name | Page chips, pages stacked full width, tap to zoom |
| `dishes` | no | Dishes grouped in categories: name + photo (required), price and veg mark optional (max 15 categories × 60 dishes) | Dish list or dish cards with photos |

Both lists are kept when switching, so changing mode never deletes work. As built:

- **Storage**: table `media` (`id uuid, user_id, kind (logo|bg|gallery|menu_page|dish), bytes, width, height,
  created_at`), files `${MEDIA_DIR}/{id}.webp` or, with `MEDIA_STORAGE=r2`, R2 objects `{id}.webp`. The profile JSON holds `/media/{id}.webp` paths of the user's own
  media only. A dish upload also stores `{id}-320.webp` (long side 320 px, the same sharp encode); `bytes` counts
  both files, so the 50 MB quota does too, and clean-up and erasure delete both. The public page asks for it
  through `srcset` (`{id}-320.webp 320w, {id}.webp 640w`; `sizes` 56px or 80px in the dish list, 13rem or half
  the screen in dish cards). `GET /media/{id}-320.webp` answers the full image for uploads made before the small
  copy existed (no sharp on the read path). Logos, backgrounds, gallery and menu pages keep one size.
- **Delivery**: public pages lazy-load images that may be below the fold (`loading="lazy"`, `decoding="async"`);
  the first menu page loads eagerly with `fetchpriority="high"`, logos and the showcase slide stay eager. Nginx
  does the compression (brotli 5, gzip 5 for older clients): it clears `Accept-Encoding` toward Next.js, which
  otherwise compresses with gzip itself and nginx's brotli is skipped. `/media/*` and `/_next/static/*` are cached
  for a year (`immutable`); HTML is not cached because every page carries its own CSP nonce.
- **Upload**: the browser resizes first (logo 480, gallery 1080, dish 640, menu page 1600, background 1280 px; 20 MB
  pre-check), then the server rules of section 5 apply (server caps: menu page 2000, dish 800, logo 512,
  background 1600, gallery 1080 px).
  - Browser (`src/lib/image.ts`): canvas smoothing set to `high`, since the default skips source pixels when a photo
    shrinks 3 times or more and leaves jagged text. The upload is sent as WebP at quality 0.95, because the server
    re-encodes it and its encode is the only lossy step visitors see. Safari, and so every browser on iPhone,
    can't encode WebP and returns a PNG, which for a photo is over 2 MB. There, an image without transparency
    goes as JPEG 0.95 and one with transparent pixels stays PNG. A file over 2 MB at 0.95 is encoded again at 0.82.
    If a file is still over 2 MB, the browser shrinks it to 80% up to 4 times, then refuses it with the server's
    "too big" text.
  - Server (`src/server/media/store.ts`): WebP quality 90, smart chroma subsampling, effort 6.
  - Measured on a real 12 MP phone photo of a printed menu (3,707,254 bytes, `tests/fixtures/README.md`), scored
    with SSIMULACRA 2.1 against the same photo resized in the browser without compression. The metric's authors
    put 80 at "not noticeable side by side at 1:1".

    | Case | Before (canvas default, WebP 0.82, then server WebP 82) | Now |
    |---|---|---|
    | Menu page 1200 × 1600 | 161,202 bytes, score 57.85 | 258,338 bytes, score 81.29 |
    | Logo 360 × 480 | 28,902 bytes, score −46.91 (jagged) | 31,162 bytes, score 83.25 |
    | Menu page from Safari | PNG of about 4 MB (4,120,415 bytes as Chromium writes it), refused as over 2 MB | JPEG upload, 237,214 bytes stored, score 81.12 |

    `tests/e2e/media-quality.spec.ts` checks these on every run (80 or more, byte budgets), and
    `tests/unit/media-quality.test.ts` checks the server alone on the full-size photo (363,020 bytes, score 80.63).
- **Limits**: 20 uploads per hour per user, 50 MB stored per user, 12 menu pages, 900 dishes.
- **Clean-up**: a nightly job deletes media older than 24 h that neither the draft nor the published page uses.
- **Validation** (zod): page name ≤ 30 chars, dish name ≤ 40, price ≤ 10, category ≤ 30; `menuMode` in `pages|dishes`.
- **Public page**: only the active mode is rendered; the other list is not sent to visitors.

## 6c. Analytics

- Scans and taps are counted on the server in `/q/{id}` and `/t/{id}` (no JavaScript). The redirect sets a 60-second
  `dtt_src` cookie; the page beacon (`POST /api/events`, `NEXT_PUBLIC_TRACKING=on`) counts a *Shared link* view only
  when that cookie is absent. https button clicks are counted exactly in `/go/{slug}/{linkId}`; `tel:` and `mailto:`
  clicks come from the beacon and are labelled approximate.
- Not counted: `HEAD`, prefetch/prerender requests, link-preview bots, crawlers, scripts and our own uptime check
  (`src/server/scan/bots.ts`), the same visitor on the same card within 30 s, and anything over 300 events an hour per IP.
- `visitor_hash = HMAC(daily_salt, ip + user_agent)`; the salt rotates daily (India time) and raw IPs are not stored.
  Raw events are deleted after 90 days; `daily_stats` keeps the per-day numbers.
- A user reads **only their own** analytics: `GET /api/me/analytics?days=7|30|90`, same shape as `src/lib/analytics.ts`.

## 6d. API contract (as built)

| Frontend module | Endpoints |
|---|---|
| `lib/auth.ts` | `POST /api/auth/sign-in/account`, `/request-password-reset`, `/reset-token-valid`, `/reset-password`, `/change-password`, `/sign-out`, `GET /api/auth/get-session`; console: `/sign-in/email` (email + password, no second step) |
| `lib/claims.ts` | `POST /api/claim/signup` (with the card's `publicId`; no card code since FEAT-0), `POST /api/auth/verify-approval`, `POST /api/auth/resend-approval` |
| `lib/draft.ts` | `GET/PUT /api/me/profile`, `POST /api/me/publish`, `POST /api/me/onboarding`, `POST /api/me/reset-kind` (rules: plan section 11.1) |
| `lib/image.ts` | `POST /api/me/media` |
| `lib/analytics.ts` | `GET /api/me/analytics?days=` |
| `components/dashboard/account.tsx` | `GET/POST /api/me/deletion-request` (ask for the account and its data to be deleted) |
| `components/editor/ai-builder.tsx` | `POST /api/me/ai-prefill` |
| `components/templates/*` | `/go/{slug}/{linkId}`, `POST /api/events`, `POST /api/alerts/{slug}`, `POST /api/reviews/{slug}` (`lib/reviews.ts` `sendRating`) |
| `lib/reviews.ts` | `GET /api/me/reviews[?before=<id>]` (`fetchReviews`), `POST /api/reviews/{slug}` (`sendRating`) |
| `/p/{slug}` page | server component on `public_profile_by_slug`; `POST /api/pages/verify` for the robot check |
| `lib/owner-api.ts` (owner console) | `/api/owner/{me, overview, users, users/{id}/approve\|resend-code\|cancel-approval\|reject\|hold\|suspend\|reactivate, batches, batches/{id}, batches/{id}/print-file\|export\|stock, codes, codes/{publicId}/deactivate\|release\|replace\|switch-off\|switch-on\|reprint, users/{id}, users/{id}/analytics\|cards\|cards/add\|erase, analytics, businesses, audit, step-up, admins, admins/{id}/resend-invite\|cancel-invite\|disable\|enable\|remove\|demote\|{promote,disable,remove,demote}/start, superadmins/start\|confirm}` (`audit`, `admins` and `superadmins` superadmin only) and `/api/console/invite/{check,accept}` (the accept-invite page) (Sell, `/api/staff/sell` and `/api/owner/sales/recent` were removed in FEAT-0) |
| `lib/passkey.ts` | Better Auth `/api/auth/passkey/*` (console accounts only; adding one needs a step-up) |
| `/setup/{id}` page | server component on `public_card_state`; `POST /api/scan/verify` for the robot check |

Shapes and status codes are listed in the endpoint table of the plan (section 12) and in the route handlers
(`web/src/app/**/route.ts`).

## 7. Platform

- HTTPS only (Let's Encrypt, auto-renewed by `certbot.timer`), TLS 1.2/1.3, HTTP/2, HSTS, TLS 1.3 0-RTT off
  (`ssl_early_data off`). Headers: nonce-based CSP with `'strict-dynamic'`, `base-uri 'none'` and
  `object-src 'none'` (set in `src/proxy.ts`), HSTS, `X-Content-Type-Options`, `X-Frame-Options: DENY`,
  `Referrer-Policy` (`no-referrer` on `/reset-password`), `Permissions-Policy`, COOP (`next.config.ts`). API answers
  get `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'` (OWASP ASVS 5.0 3.4.3 and 3.4.6).
- The Next.js image optimizer is off (`images.unoptimized`): `/_next/image` answers 404, so the image decoders behind
  it (December 2026 DoS advisories, October 2026 SVG RCE) can't be reached. Uploads are re-encoded once by sharp (section 5).
- Runtime floors (`deploy/lib.sh`): setup and releases stop on Node.js older than 26.15.1 (CVE-2026-143945) or an
  Ubuntu nginx package older than 1.24.0-2ubuntu7.23 (USN-9159-1, USN-9182-1, USN-9796-1). `web/.npmrc`: no dependency install
  scripts, and `npm install` takes only versions at least 7 days old (OWASP Top 10:2025 A03).
- The uptime check also emails `ALERT_EMAIL` once per certificate when the served TLS certificate has fewer than 14
  days left (Let's Encrypt sends no expiry emails since June 2025).
- VPS (`deploy/setup-server.sh`): UFW (22 rate-limited, 80, 443), SSH keys only, root login off, fail2ban for SSH,
  unattended security upgrades, PostgreSQL on localhost only, Next.js on 127.0.0.1:3000 only, services as a non-root
  user with systemd sandboxing.
- Nginx `limit_req` per IP on `/q/` and `/t/` (120/min), `/api/auth/` and `/api/claim/`, the console and the AI
  endpoint; `limit_conn`; 3 MB body cap; access log without query strings.
- "Per IP" everywhere (Nginx and app) means one IPv4 address or one IPv6 /64, so a client cannot rotate addresses
  inside its own /64 to get fresh limits (`map $remote_addr $dtt_client` in the Nginx config, `clientIp()` in
  `src/server/http/ip.ts`).
- Secrets in `/etc/designtotap/env` (mode 600, generated by the setup script); never in git or logs. The app refuses
  to start in production with test keys, placeholders or test overrides.
- Audit log table: owner sign-ins, approvals, rejections, holds, suspensions, batches, print files, exports,
  releases, card replacements, publishes (who, what, when, IP as an HMAC).
- Backups: daily `pg_dump` + media, encrypted with age, 14 kept, copied off the server with rclone to a Cloudflare
  R2 bucket (token scoped to that bucket, 30-day bucket lock so the server can't delete copies, 90-day lifecycle
  rule, 31-day rule on `media/` for the R2 image copies); the R2 copy is required before go-live (RUNBOOK step 13).
  A monthly restore test restores the newest one into a scratch database. Uptime check every minute with one email per outage.
- Email (Resend): the worker sends one at a time, at most 5 a second (Resend's limit is 10 requests a second per
  team). A quota 429 pauses sending until the reset instead of dropping emails; the console Overview shows the pause.
  Gaadi Hatao alert emails share the daily quota and are capped at 50 per UTC day (section 6b); they are the only emails
  dropped when late (older than 1 hour).
  `POST /api/webhooks/resend` accepts only Svix-signed deliveries (`RESEND_WEBHOOK_SECRET`, raw body, 5-minute
  timestamp window, 64 KB, 120/min per IP, each delivery id once); hard bounces and complaints put the address on a
  suppression list that the worker skips.

## Where things live

| Piece | File |
|---|---|
| Route redirects and nonce CSP | `src/proxy.ts` |
| Server checks for dashboard and console pages | `src/app/dashboard/layout.tsx`, `src/app/ar-hq/(panel)/layout.tsx` |
| Session guard, step-up, card sign-in plugin | `src/server/auth/*` |
| Limits (section 9 of the plan) | `src/server/limits.ts` |
| Turnstile verification | `src/server/turnstile.ts` |
| Database schema, RLS, binding trigger | `src/server/db/schema.ts`, `drizzle/0002_security.sql` |
| Security headers | `next.config.ts` |
| Server deployment | `deploy/` |

## Added after the first build

- **In-app guides** (owner console *How to use*, and *Watch how it works* on the card set-up screen) are scripted
  replays of real screenshots. Record them again after changing a screen: `npm run guide:capture`. Customer screens
  are public files in `public/guide`; console screens are in `guide-assets` and served only to a signed-in owner by
  `GET /api/owner/guide/{file}`.
- **Car alerts**: at most 10 alert emails per car per UTC day (`LIMITS.gaadiHatao.emailsPerCarDay`), on top of the
  50 a day across all cars; the owner is emailed once when a car reaches it.
- **Owner sign-in without the phone**: the sign-in screen took one of the backup codes. Gone since 31 Dec 2026:
  console sign-in is email + password (section 1).
- **Batches**: *Generate batch* needs the step-up password (``POST /api/owner/batches``). There is no confirmation box. The
  print file (``POST /api/owner/batches/{id}/print-file``) holds only the card fronts and a CSV of ids and links (no card
  code since FEAT-0), so it needs no step-up: it is built on request, never stored, can be downloaded again (owner
  session, same origin, 30 per owner per hour, every download audited ``batch.print_file``). Downloading doesn't put
  cards in stock: the owner taps *Mark as in stock* when the printed cards arrive (``POST /api/owner/batches/{id}/stock``,
  only after the first download, audited ``batch.stock``). Only In stock cards can be set up.
- **Sell removed, no card code (FEAT-0)**: see section 2 and the trade-off in section 2.1.
- **Live pages** (``/ar-hq/businesses``) is look-only: every published page with its owner, card and type, with links to
  open the page or manage the account in *Users*. Accounts are managed only in *Users*, cards only in *Codes*.
- **New pages start blank**: no sample text, photos or menu. Visitors only see buttons with a link, real photos and
  real dishes (`src/lib/live-view.ts`).
