# Desintotap – QR claim, approval and permanent binding

**Implementation plan · written 11 December 2026 · backend built 22 December 2026 (see section 0)**

This is the plan for the one feature the client cares about most: the owner prints QR codes in bulk, sells them in
the shop, the buyer scans one to sign up, the owner approves the account, and from then on that QR is tied to that
account forever and always opens its page.

Security is the first requirement. People passing the shop will try to claim QRs that are not theirs, guess codes and
spam sign-ins. Every step below says what can go wrong and what stops it.

Related: [security-and-backend-flow.md](security-and-backend-flow.md) (general platform security, analytics, API list).
Where the two documents differ, **this one wins** for anything about QR codes, claiming and approval.

---

## 0. Status: what was built

The backend described here is built (Next.js 16.5 + PostgreSQL 19 + a pg-boss worker) and replaces every demo module
of the frontend. Deployment for the Hostinger KVM 2 VPS is in [`deploy/`](../../deploy/) with a step-by-step
[`deploy/RUNBOOK.md`](../../deploy/RUNBOOK.md); the Linux check results are in
[`deploy/test/RESULTS.md`](../../deploy/test/RESULTS.md).

Where the build differs from the text below, the build wins. The differences, with the reason for each:

| Topic (section) | Plan text | As built | Why |
|---|---|---|---|
| Runtime (13) | Node 22 LTS, PostgreSQL 16+ | **Node.js 26 LTS** (NodeSource) and **PostgreSQL 19** (PGDG) on the VPS; `engines.node >= 22.12` so Node 22 runs build and tests locally | newer supported majors on 22 Dec 2026 |
| User sign-in (4 step 5, 12) | `POST /api/auth/sign-in/email` | **`POST /api/auth/sign-in/account`** (custom Better Auth plugin `cardAuth`, which also serves `verify-approval`, `resend-approval` and `reset-token-valid`). `sign-in/email` is the **owner** sign-in (then TOTP or passkey); a user account there gets the generic "Email or password is incorrect." | the built-in endpoint cannot return the waiting / paused / approval-code states or create the 15-minute pending-verification session |
| Breached passwords (6.1) | Better Auth `haveIBeenPwned()` plugin | one policy function for card sign-up, reset, change password and the owner CLI: the 15–128 character rules + HIBP k-anonymity range check, **fail closed** ("We couldn't check this password right now…") | one rule set everywhere; tests run offline against a stub |
| Admin plugin (13) | Better Auth admin plugin | **not used**; roles live in `users.role`, owner actions are app endpoints with audit logging | its create-user and impersonation endpoints contradict "no owner-created logins" |
| Session cookie (6) | users `SameSite=Lax` | **`SameSite=Strict`** for everyone, `HttpOnly`, `Secure`, prefix `dtt` (`__Secure-dtt.session_token` in production); users stay signed in 30 days, the owner 7 days | no flow needs the cookie on a cross-site navigation |
| Uploads (6b-1 of the security doc) | 2 MB vs 8 MB input | the browser resizes to WebP first (20 MB pre-check, phone photos are 5-12 MB; JPEG on Safari, which can't encode WebP; a second, smaller encode if a file comes out over 2 MB, then up to 4 steps to 80% of the size, so every upload stays under 2 MB), the server caps each upload at **2 MB**, sniffs PNG/JPEG/WebP, re-encodes with sharp (logo 512, dish 800, menu page 2000, background 1600, gallery 1080 px; WebP quality 90, tuned on a real phone photo) | both limits hold and nothing the UI accepts fails |
| Media storage (5, 13) | files in `MEDIA_DIR` | `MEDIA_STORAGE=local` (default, files in `MEDIA_DIR`) or `r2`: a **private** Cloudflare R2 bucket through `aws4fetch` 1.0.20 (SigV4, 10 s timeout, 2 retries on 5xx/429), still served by the app at the same `/media/{uuid}.webp` URLs with the same headers; a partial R2 config (not all four `R2_` values) refuses to start, `R2_ENDPOINT` is a test override refused in production; switch-over in RUNBOOK step 20. `/media` reads only ids with a `media` row and, with R2, keeps recently served images in memory (64 MB; the row is checked first). Clean-up and erasure delete from both stores when the `R2_` values are set. With R2 the nightly backup copies images to the locked backups bucket under `media/` with a read-only token (`BACKUP_MEDIA_RCLONE_REMOTE`; the backup fails without it); a 31-day lifecycle rule on `media/` deletes each copy the day after its 30-day lock ends, so live images are copied again monthly with a fresh lock. A take-over of the VPS (root holds read/write keys for both buckets) can still delete the images whose copy is between two locks, a day or two a month per image (RUNBOOK step 13) | room to grow past the VPS disk with no change to URLs, CSP or caching, and erasure stays final at once in both stores (no public bucket or CDN copy; backups keep copies until they expire, as before); `aws4fetch` has no dependencies, unlike the AWS SDK |
| Image delivery (10) | – | a dish upload also stores `{id}-320.webp` (320 px, same encode, counted in the quota, deleted with the upload); dish photos use `srcset` + `sizes` and fall back to the full image for older uploads (the read path never runs sharp); images below the fold load lazily (`decoding="async"`), the first menu page eagerly with `fetchpriority="high"`; nginx clears `Accept-Encoding` toward Next.js and compresses every text answer itself (brotli 5, gzip 5); caching unchanged (`/media` and `/_next/static` immutable, HTML uncached for the CSP nonce). Measured by `tests/e2e/page-weight.spec.ts` | bytes per view: dish photos show at 56–80 CSS px and a menu can have 60 or more, and brotli never reached browsers before |
| Scan answers (4 step 1, 3.2) | state screen at `/q` | `/q/{id}` and `/t/{id}` answer **302 to `/p/{slug}`** for an active, published card and **302 to `/setup/{id}`** for everything else, unknown ids included (identical answer); `/setup/{id}` renders the state screen | one small redirect handler; unknown and known ids look the same |
| Shared-link views (10, security doc 6c) | `?s=qr` query | the `/q` / `/t` redirect sets a 60-second `dtt_src` cookie; the page beacon counts a *Shared link* view only without it. https buttons go through **`/go/{slug}/{linkId}`** | link ids are unique per page only; no query string in shared URLs |
| Batches (7) | up to 5,000 codes | up to **5,000**; cards start `generated` and become `in_stock` when the print file is downloaded; the print file is **one ZIP** (vector PDF + CSV), AES-256-GCM sealed, downloadable once within 24 h after step-up; no re-issue (client's choice) | a lost or expired print file means making a new batch |
| Email (13) | Nodemailer + client SMTP | **Resend** HTTP API (brief); every email is an encrypted pg-boss job, sent by the worker | approval codes and reset links must exist only in the email |
| Gaadi Hatao (8 row 23, 9; 6b of the security doc) | relayed alerts; owner's number never sent to the browser | alerts are **emailed** to the owner's sign-in address through Resend (`AlertDelivery` = email, at most 50 alert emails per UTC day across all cars, dropped when older than 1 hour); the page shows the **owner's name and number with a Call driver button** (`noindex`), prefilled from the sign-up | client decision, 24 Dec 2026; Resend's free plan allows 100 emails a day for everything |
| Sale step (4 step 0, 2, 9) | staff mark a card Sold at the counter; only Sold cards can be set up | **removed (FEAT-0)**: no Sell screen, no `POST /api/staff/sell`, no `GET /api/owner/sales/recent`. A card **In stock** is ready to set up. The `sold` enum value stays (Postgres can't drop it); `drizzle/0005_no_card_code.sql` moves existing `sold` cards to `in_stock`, and the code treats any `sold` card exactly like `in_stock`. Reject, cancel approval and release put a card back **In stock** | client decision: "the Sell should be removed" |
| Card code (3.1, 3.4, 4 step 2, 9) | 8-character code under a scratch-off panel, checked before the sign-up form, claim ticket cookie | **removed (FEAT-0)**: a normal printed card. Scan → sign-up form → the **owner approves after checking the name, phone number and email** (for example by calling). No `POST /api/claim/code`, no `dtt_claim` ticket, no card-code lock or limits, no scratch-panel copy. `POST /api/claim/signup` takes the card's `publicId`. Every other control stays (see the trade-off in security-and-backend-flow.md section 2.1). `card_code_hmac` is now nullable and unused; it, `card_code_version`, `code_fails_*`, `locked_until`, `claim_tickets` and `print_files` stay one release for rollback | client decision; owner approval is the gate |
| Phone and names (4 step 3, 11) | phone optional; card named after the business | **phone required**: an Indian mobile (`+91` and 10 digits starting 6–9, stored E.164). Business name may be empty (a personal page; `claims.business` nullable). A card is named after its business, or the person for a personal page. The account's email is its main ID and is shown on every card; Users, Codes and Live pages search by **email, phone number or name** | client decision |
| Approval screen (4 step 4, 8 row 25) | card ID, batch, sale, "card code checked", sign-up N of 3, email, name, business, phone, IP country, device, time between sale and sign-up | name, mobile number (tap to call), email, card ID and batch, when the request was sent, device, and how many requests the card has had. **No IP country**: nothing stores or shows a country | decision, 27 Dec 2026: it needs a third-party GeoIP data file and a monthly download on the VPS, and it is more personal data (DPDP data minimisation); the owner checks the person by calling the number |
| Print file (7) | one-time download within 24 h after step-up, AES-256-GCM sealed, PDF front + back with the card code, CSV with codes | holds nothing secret, so it is **built on request and never stored**: PDF of the card fronts only (one page per card) + CSV `Printed ID, QR link, NFC link`; owner session and same origin, **no step-up** (making the batch already asked for one), downloadable again, 30 per owner per hour, every download audited `batch.print_file`. The first download lets the batch go in stock | nothing to protect; one less way to lose a batch |
| Cards per account (5, 11) | one QR per page, `profiles.qr_id` is the page's card | **several cards per account**. `qr_codes.account_id` stays set once (`qr_binding_guard` unchanged). Card → page lookups (`/q`, `/t`, `/setup`, `/p`, publish, the three SECURITY DEFINER functions in `drizzle/0007_multi_card_lookups.sql`) join `profiles.user_id = qr_codes.account_id`, so every active card of an account opens its page. `profiles.qr_id` stays NOT NULL + unique and means the **main card** (My QR, shared-link views and Gaadi Hatao alerts are attributed to it); it moves to another active card when the main one is switched off or replaced. New trigger `profile_card_guard` refuses a profile pointing at a card bound to another account. A page is live when the account is approved and at least one of its cards is active. Publish clears the scan cache of every card of the account | client request: more than one card for a shop |
| Switch off one card (5) | only *Replace card* changes a shop's card; account suspend stops the page | an owner can **switch off one card** (status `suspended` + `qr_codes.switched_off_at`, check `qr_codes_switched_off_status`) and switch it on again (`POST /api/owner/codes/{publicId}/switch-off` / `switch-on`, no step-up, audit `card.switch_off` / `card.switch_on`). Account suspend works as before; reactivate turns on only cards that weren't switched off by hand. Switching off the last card takes the page offline until one is switched on. In the console, *Deactivate* on an active card row switches off that card only; *Deactivate* in Users suspends the whole account | client request: a deactivate toggle per card |
| Replace card (5) | old card retired for good, new in-stock card bound | **Replace no longer retires**. Body `{newPublicId, reason, keepOld}` (step-up): the new in-stock card, picked from a list or scanned in the console, becomes active, bound to the same account and the main card. `keepOld: true` keeps the old card working too; `keepOld: false` switches it off (reversible). Audit `card.replace` `{replaces, keepOld, reason, accountId}` and `card.switch_off` when the old card goes off. `retired` is now used only by erasure, and is still final | client request: the old card stays active or is disabled by a toggle |
| More cards for a shop (extra requirement) | – | owner only, step-up, 1–50 per action, 20 files per owner per hour (shared with *From stock*), audited, built on request and never stored, `no-store` + `nosniff`, no secret inside. **Same card** (`POST /api/owner/codes/{publicId}/reprint {copies}`, audit `card.reprint`): ZIP of N copies of an active card's front + CSV, same QR, ID and NFC link. **New card** (`POST /api/owner/users/{id}/cards {count}`, audit `card.issue_for_account`): N new random IDs bound straight to an approved, activated shop with an active card, in one transaction, inside an issued batch (`batches.issued_for`, hidden from Batches and Overview); they never pass In stock, so nobody else can claim them, and `card_code_hmac` is null. **From stock** (`POST /api/owner/users/{id}/cards/add {publicId}`, audit `card.add_to_account`) binds one in-stock card. A lost New-card file is recovered with Same card | client request; the binding trigger still forbids moving a card |
| Owner analytics and shop details (10) | each shop sees its own analytics | the owner sees **platform traffic** on Overview (`GET /api/owner/analytics?days=7\|30`: views, QR scans, NFC taps, shared-link views, visitors, exact and approximate clicks, a daily series, the top 5 shops), **per-card scans and visitors** (30 days) on active card rows, 30-day traffic, cards and page problems on Live pages, and a **shop details page** `/ar-hq/users/{id}` (`GET /api/owner/users/{id}`, `GET /api/owner/users/{id}/analytics?days=7\|30\|90`): account, cards with their own actions, page state, the same traffic report the shop sees, recent sign-ins (device and times, no IP) and a timeline from the audit log. *Visitors* are unique per day, added up over the range (the salt rotates daily), and labelled so | client request: see each shop's traffic from the console |
| Consent and deletion (DPDP Act 2023, Rules 2025) | – | `/terms` and `/privacy` (with `#cookies`), linked from every footer and sign-in screen; business facts the client hasn't given are null in `src/lib/legal.ts` and render nothing, and `npm run check:release` lists them (not part of `npm test` or `deploy/release.sh`). Card sign-up shows an itemised notice and a required, unticked consent box; `POST /api/claim/signup` needs `consent: true` (400 otherwise, checked before the new/existing email split) and stores `users.consent_version` + `consented_at` for a new account. A shop asks for deletion on its Account page (`POST`/`GET /api/me/deletion-request`, 3 a day, owner emailed); the owner erases from the details page (`POST /api/owner/users/{id}/erase {confirm: "ERASE"}`, step-up, only with an open request): cards retired for good, page, media, events, claims, credentials, sessions and codes deleted, the account row anonymised (`erased_at`); the insert-only audit log stays. Open legal items are in `docs/legal-dpdp.md`. For the paid service, `/pricing`, `/refunds`, `/contact` and `/shipping` (only when cards are delivered) read the same config and are linked next to Terms and Privacy; `npm run check:release` lists every fact the enabled pages need (`docs/legal-paid-service.md`) | Indian DPDP Act; client request |
| Owner forgot password (6, 7) | owner recovery = the 10 backup codes printed once | *Forgot password?* on `/ar-hq/login` opens `/ar-hq/forgot-password`: same `POST /api/auth/request-password-reset`, same answer, Turnstile and limits as customers (3 links per email per hour, 10 per network). The link (approved console accounts with a verified email: superadmins and admins, console accounts row) opens `/ar-hq/reset-password` (`no-store`, `noindex`, `no-referrer`, token removed from the address bar). The reset changes **only the password**: the link creates no session, every session of that account is revoked, other reset links are deleted, audit `owner.password_reset`, and the account is emailed `owner_password_changed` (time, device, first two parts of the IP). Sign-in afterwards is email + the new password. Without access to the email, recovery stays on the server (RUNBOOK section 17) | client request: "option to forget password for admin" |
| Console accounts (6, 7) | one owner; sign-in with password + authenticator code (TOTP) or passkey; `staff` for the shop counter | **email + password** sign-in (client decision, 31 Dec 2026): the Better Auth `twoFactor` plugin is removed, `/api/auth/two-factor/*` answers 404, and `two_factors`, `totp_last_step` and `users.two_factor_enabled` stay, unused, for rollback; passkeys stay optional (Security page). Roles: `users.role = 'owner'` is a **superadmin**, `'staff'` an **admin** (no enum change). Superadmins manage console accounts and read the audit log; admins do everything else. Seats: at most **2 admins** and **2 superadmins**, and always at least one approved superadmin, enforced in PostgreSQL by the trigger `console_seat_guard` on `users` with the one-row table `console_settings` (migration `0013_console_accounts`; invited and disabled accounts hold a seat, removed ones don't; the app role can only read the caps). Step-up is the **password** within 10 minutes (`POST /api/owner/step-up {password}`). A superadmin adds an admin by an emailed set-password link (`/ar-hq/accept-invite`, 24 h, single use, keyed hash, creates no session). Adding a superadmin, making an admin one, and disabling, removing or demoting **another** superadmin need a **6-digit code emailed to the acting superadmin** (10 min, 5 tries, single use, bound to the session and to the stored request); after a disable, remove or demote of a superadmin, that account and every active superadmin are emailed (`console_account_changed`: what, by whom, when). Disable and remove end the account's sessions at once, a password change ends the other ones; every action is audited (`console.*`, `owner.password_change`). `owner:create` makes a superadmin with a password only. Trade-off: RUNBOOK section 10 | client request: "I don't want to use the authenticator thing… email password", "max 2 can be added, and superadmin is the main", "the superadmin can make a new superadmin… it requires OTP" |
| Star rating (Business, QR Menu) | – | a shop can turn on a **star rating block** (`Profile.reviews {enabled, googleUrl}`, draft → Publish; off on new pages). `POST /api/reviews/{slug}` `{stars, message?, turnstileToken}`: Turnstile (action `page_rating`) on every rating; 20 per page and visitor per 10 min and 60 per network per hour (both before Turnstile; no nginx zone of its own, `/api/reviews/` is in the general zone like `/api/alerts/`); one stored per visitor per minute (advisory lock, parallel taps count once; short because the visitor hash is IP + user agent, which customers on one shop Wi-Fi can share); bots and prefetch not stored; 404 unless the page is live, Business or QR Menu and the block is on (unknown addresses count like alerts). 4-5 stars are recorded on the tap and answered `{ok: true, redirect}` with the **published** Google review link (allowlist in `src/lib/google-review.ts`: https `g.page`, `search.google.com/local/writereview\|reviews`, `www.google.com/maps`, `maps.google.com`, `maps.app.goo.gl`; never in the page HTML); 1-3 stars are recorded with an optional note (≤ 500 characters) and the answer and screen never mention Google. Table `page_reviews` (RLS, stars, note, daily visitor hash, no IP), deleted after 180 days (`events.purge`) and on erasure. The shop reads them on `GET /api/me/reviews`. **Review gating:** sending only 4-5 star visitors to Google goes against Google's review policy, and Google may remove the shop's reviews; the editor says so | client request |

Versions checked with `npm view` on 22 Dec 2026 and pinned: `next` 16.5.3, `react` 19.3.1, `better-auth` and
`@better-auth/passkey` 1.7.31, `drizzle-orm` 0.45.4, `pg` 8.23.1, `zod` 4.6.7, `@node-rs/argon2` 2.2.2,
`rate-limiter-flexible` 11.9.0, `pg-boss` 12.43.0, `resend` 6.50.1, `sharp` 0.35.6. Re-check advisories before
go-live (RUNBOOK "Before go-live"). Re-checked on 25 Dec 2026 against the Next.js, React, Better Auth, Node.js,
PostgreSQL, nginx/Ubuntu and sharp advisories: every pinned version has the fixes. `better-auth` 1.7.32 and
`resend` 6.51.2 were 1 day old and fix no advisory, so they wait for the 7-day `min-release-age` in `web/.npmrc`.

---

## 1. Decisions at a glance

| Topic | Decision |
|---|---|
| Stack | Next.js 16 (App Router, Node runtime) + PostgreSQL on the client's Hostinger VPS, behind Nginx. Drizzle ORM. Better Auth for email + password sign-in, password reset, sessions and optional console passkeys (no TOTP since 31 Dec 2026, section 0). `rate-limiter-flexible` on PostgreSQL. Cloudflare Turnstile on public forms. |
| Sign-up | **Only from a physical card.** There is no sign-up link or page anywhere on the website. |
| QR ID | 12 random characters (Crockford Base32, about 60 bits). Printed as `AR-7K3M-9P2Q-XH4T`. Cannot be guessed. |
| Card code | 8 random characters (about 40 bits), shown `XXXX-XXXX`, printed on the **back of the card under a scratch-off panel**. Stored only as a keyed hash. It opens the sign-up screen for that one card. |
| Who can sign up | Only on a card that staff marked **Sold**, and only with that card's code. Unsold stock can't be set up even if its panel is scratched. |
| Sign-up screen | Email + password (15–128 characters, NIST SP 800-63B-4, breached-password check, Argon2id) + name, business, phone (optional). The request goes to the owner and the card is reserved. |
| Limits per card | 5 wrong card codes → card locked 30 min; 10 wrong in total → card **On hold**; 3 sign-up requests per card in total, only 1 waiting at a time; plus per-IP, per-email and global limits and Turnstile (section 9). |
| Approval | The owner approves or rejects each sign-up. Approval emails a **6-digit approval code** (7 days, 5 tries, single use, stored as a keyed hash). |
| First sign-in | Email + password, then the 6-digit approval code (needs both the password and the inbox). Then the user picks the business type and builds the page. Later sign-ins: email + password. Forgot password: 1-hour email link. |
| Console sign-in (as built, section 0) | Superadmins and admins sign in with email + password (passkey optional). Sensitive actions ask for the password again. Up to 2 admins and 2 superadmins; a new superadmin needs a code emailed to the superadmin adding it. |
| Binding | When the approval code is entered, the card is bound to the account permanently. A database trigger blocks any change. The only exception is an owner-only "replace damaged card", which retires the old card for good. |
| What others see | A bound card opens the business page (302 to `/p/{slug}`), or "Coming soon" with the business name until the page is published. |
| Scans and taps | Counted on the server, at separate URLs for QR (`/q/…`) and NFC (`/t/…`), with bot and prefetch filtering (section 10). |
| Visual uniqueness | Every QR encodes a different ID, so every pattern is different. Batches can also use a design style (dots, rounded eyes, colour). |

---

## 2. How it works, in plain words

1. **Owner generates a batch** in the owner console, for example 500 cards. Each card gets a random ID and a random
   **card code**. The owner downloads the print file **once**; card codes are never shown again.
2. **The printer prints cards**: QR + short ID + `desintotap.in` on the front, the card code under a **scratch-off
   panel** on the back, and the line "Don't buy if the panel is scratched". The client writes the NFC tag with the NFC
   link and **locks** it.
3. **Cards go on the shelf** as *In stock*. Scanning one shows "Not activated yet. Buy it at the shop." Nothing else.
4. **At the sale**, staff scan the card on the *Sell* screen. It becomes *Sold*.
5. **The buyer scans the card** (camera or NFC tap) → "Set up your card" → scratches the panel and enters the
   **card code**.
6. **Right code → sign-up screen**: email, password (twice), name, business name, phone. *Send for approval*.
7. **The request goes to the owner** (super admin). The card is reserved: anyone else who scans it sees "This card is
   being set up".
8. **Owner approves** → the server emails a **6-digit approval code**.
9. **The buyer signs in** with email + password and enters the approval code. The card is now bound to the account
   for good.
10. **The buyer picks** QR Menu, Personal, Business or Gaadi Hatao, picks a template, builds the page and publishes it.
11. **From then on**, every scan of that card and every tap of its NFC chip opens that page for anyone.

```mermaid
stateDiagram-v2
  [*] --> generated: owner creates batch
  generated --> in_stock: print file downloaded
  in_stock --> sold: staff sells it
  sold --> claim_pending: card code + sign-up sent
  claim_pending --> sold: owner rejects (sign-up deleted)
  claim_pending --> held: owner holds (fraud) or 3rd rejection
  sold --> held: 10 wrong card codes
  claim_pending --> approved: owner approves, approval code emailed
  approved --> active: user signs in and enters the approval code
  approved --> sold: owner cancels the approval (code never entered; account deleted)
  approved --> held: owner cancels the approval of the card's last allowed sign-up
  active --> suspended: owner suspends account
  suspended --> active: owner reactivates
  active --> retired: owner replaces a damaged card
  held --> sold: owner releases after checking (counters reset)
  retired --> [*]
```

`retired` is final. A retired card is never bound to anyone again.

---

## 3. QR and NFC design

### 3.1 Identifiers

| Value | Format | Entropy | Stored as | Where it appears |
|---|---|---|---|---|
| `public_id` | 12 chars, Crockford Base32 (no I, L, O, U) | ~60 bits | plain, unique index | QR URL, NFC URL, printed `AR-XXXX-XXXX-XXXX` |
| `card_code` | 8 chars Crockford Base32, shown `XXXX-XXXX` | ~40 bits | `HMAC-SHA256(CARD_PEPPER, public_id ‖ code)` | under the scratch-off panel; one-time print file |
| `approval_code` | 6 digits | ~20 bits | `HMAC-SHA256(CARD_PEPPER, user_id ‖ code)` | approval email only; 7 days, 5 tries, single use; only usable after the right password |
| `claim_id` | UUIDv7 | – | plain | server only |

- Generated with `crypto.randomInt` / `crypto.getRandomValues` (CSPRNG, no modulo bias). Never sequential, never
  derived from time.
- Why the card code is enough at 8 characters: it is checked online only, per card, and a card allows 10 wrong codes
  in total before it goes On hold, so a guess succeeds about once in 10¹¹ tries.
- Why 6 digits is enough for the approval code: it is a second step after the right password, for one account, with
  5 tries before it dies.
- Why HMAC and not Argon2id for codes: they are random, not chosen by people, so a keyed fast hash is enough. The
  pepper lives in an environment variable, so a database leak alone reveals no codes. Comparison is constant-time
  (`crypto.timingSafeEqual`).
- Input is normalised before checking: uppercase, strip spaces and dashes, map `I/L→1`, `O→0` (Crockford rules).

### 3.2 URLs

| Medium | URL | Counted as |
|---|---|---|
| QR | `https://desintotap.in/q/{public_id}` | QR scan |
| NFC | `https://desintotap.in/t/{public_id}` | NFC tap |
| Sharing | `https://desintotap.in/p/{slug}` | Page view (shared link) |

- `/q` and `/t` answer with **302** to `/p/{slug}`, `Cache-Control: no-store`, so every scan reaches the server and
  people who share the page share `/p/…`, not the QR link. This keeps scan counts honest (section 10).
- The redirect target is always a path on our own domain, built from the database. Never from user input
  (no open redirect).
- `public_id` never changes. The page `slug` may change; `/q/{id}` always resolves to the current slug.

### 3.3 Every QR looks different

- The pattern of a QR comes from its data, so 500 different IDs give 500 different patterns.
- Batches can add a **design**: module shape (square, rounded, dots), eye style, and a dark colour from a palette.
  Rules so they still scan:
  - error correction **Q** (25%); **H** if a centre logo is used, logo under ~25% of the width;
  - dark modules on a light background, contrast at least 4.5:1;
  - quiet zone of 4 modules; printed size at least 2.5 × 2.5 cm;
  - print as vector (SVG/PDF).
- Before a batch is released, the console renders 5 random codes from it and the owner test-scans them on a phone.

### 3.4 The printed card

- Front: QR, `AR-XXXX-XXXX-XXXX`, the domain text `desintotap.in` (people can check where it goes).
- Back: the card code under a **scratch-off** panel (or inside a sealed sleeve), and "Don't buy if the panel is
  scratched". Staff check the panel at the sale.
- Tamper-evident lamination if the card is shown on a counter.

### 3.5 NFC tags

- The client writes `https://desintotap.in/t/{public_id}` and then **permanently locks** the tag
  (NTAG213/215/216 static lock bits), so nobody can rewrite it to a scam link.
- Optional upgrade for anti-cloning: **NTAG 424 DNA** with SUN messages. Each tap adds a fresh AES-signed counter to the
  URL, which the server verifies, so copied tags and replayed links are rejected. Costs more per tag; the plan keeps
  the server ready for it (`/t/{id}?picc_data=…&cmac=…`).

---

## 4. The card flow, step by step

Every step is a server action or route handler that checks everything again, in one transaction with the card row
locked (`SELECT … FOR UPDATE`). The browser is never trusted.

### Step 0 · Sale (removed in FEAT-0, see section 0)

- Staff or owner session. Lock the card row, check `in_stock`, set `sold`, `sold_at`, `sold_by`, audit log.
- Only a Sold card accepts its card code, so a scratched card on the shelf is useless.

### Step 1 · Scan (`GET /q/{id}`, `GET /t/{id}`)

| Card state | What the visitor sees |
|---|---|
| unknown ID | Generic "This code isn't valid." (same response and timing as other errors) |
| `generated`, `in_stock` | "Not activated yet. Buy it at the shop." No form. |
| `sold` | "Set up your card" → card code (step 2) |
| `claim_pending`, `approved` | "This card is being set up" + *Sign in*. No form. |
| `held` | "This card is on hold. Please contact the shop." |
| `active` + page published | 302 to the business page |
| `active` + not published | "Coming soon" with the business name |
| `suspended`, `retired` | "This card no longer opens a page." |

### Step 2 · Card code (removed in FEAT-0, see section 0)

- Turnstile (Siteverify on the server), then: card `sold`, not locked, sign-up limit not reached, compare the HMAC.
- **Wrong code**: count it per card, per IP and globally. 5 wrong in a row → card locked 30 minutes; 10 wrong in total
  → card `held` and the owner is emailed. The answer never says how close the guess was.
- **Right code**: create a **claim ticket**: 32 random bytes, stored hashed, valid 30 minutes, bound to this card, in an
  `HttpOnly; Secure; SameSite=Strict` cookie. Reset the "wrong in a row" counter.

### Step 3 · Sign-up (`POST /api/claim/signup`)

- Needs the claim ticket (the card code is checked again through it) and Turnstile. Fields: email, password, name,
  business name, phone (zod: email format and length, name and business 2–60 characters, phone in E.164, password
  rules from section 6, unknown fields rejected).
- One transaction: lock the card row, check it is still `sold`, check the card has used fewer than 3 sign-ups, then:
  - **new email**: create the user (`status = pending`, Argon2id password hash), a `claims` row (`pending`), set the
    card `claim_pending`, count the sign-up on the card, delete the ticket, audit log, email the owner "1 new sign-up";
  - **email already has an account**: change nothing on the card (it stays `sold` for its buyer), count the sign-up,
    and email that address "Someone tried to set up a card with your email. If it was you, sign in instead."
- The answer is **the same in both cases** (text, status, padded timing): "Waiting for approval".
- If two sign-ups race on one card, the row lock and the state check let exactly one in.

### Step 4 · Owner approval (owner console)

- The owner sees: card ID, batch, sale date and staff member, "card code checked", "sign-up N of 3 on this card",
  email, name, business, phone, device, time between sale and sign-up. (As built there is no sale or card code and
  no IP country; section 0.)
- **Approve** needs a fresh owner session (step-up: as built, the password within the last 10 minutes). One transaction:
  user `approved`, claim `approved`, card `approved`, create the **approval code** (6 digits, CSPRNG), store its HMAC
  with `expires_at = now() + 7 days`, `tries = 0`, audit log, queue the approval email ("Your account is approved.
  Sign in and enter this code: 482913. If you didn't sign up, ignore this email; nothing happens without your
  password."). The plain code exists only in that email.
- **Resend code** (owner, or the user after the right password, once a minute and 5 per day): a new code replaces the
  old one.
- **Reject**: the pending user and claim are deleted (so the buyer can sign up again from the card), the card goes back
  to `sold`; on the 3rd rejection the card goes `held` instead.
- **Hold card** (suspected fraud): card `held`, user `rejected`, IP noted. Only the owner can release it, which also
  resets the card's counters.
- **Cancel approval** (as built, step-up): for an approved account that never entered its code, e.g. a mistyped
  email (the code and every resend go to the wrong inbox) or a password forgotten before the first sign-in (reset
  links work only for activated accounts, threat 6a). In one transaction, with the lock order users → approval_codes →
  claims → qr_codes: the empty page row and the account are deleted (claim, credential, sessions, approval code and
  pending verification go with it), so the emailed code stops working and the email is free again; the card goes back
  to `sold`, or to `held` when that was its last allowed sign-up; audit `user.cancel_approval`. The console shows it
  on approved accounts that are not activated yet (`POST /api/owner/users/{id}/cancel-approval`).

### Step 5 · First sign-in (`POST /api/auth/sign-in/account` → `POST /api/auth/verify-approval`)

- The user signs in with email + password. Right password on an approved account that hasn't entered its code →
  a short **pending-verification session** (15 minutes, can do nothing but enter the code or ask for a new one).
- The user enters the 6-digit approval code. 5 wrong tries kill the code (send a new one). Right code, in one
  transaction: lock the user and card rows, check the card is `approved` and bound to this claim, mark the code used,
  `email_verified = true`, card `active`, `qr_codes.account_id = user.id` (**permanent**), `activated_at = now()`,
  revoke the pending session and start a full one (new id), audit log, welcome email.
- Because the code needs the right password first, neither a stolen password nor a stolen inbox alone can open an
  account. This also stops **pre-account hijacking** (someone signing up with another person's email): the inbox
  owner can't use the code without the stranger's password, and password reset only works for activated accounts
  (OWASP Email Validation and Verification Cheat Sheet).
- Then the user chooses the page type (`menu | personal | business | vehicle`), a template, builds and publishes.

```mermaid
sequenceDiagram
  participant B as Buyer
  participant St as Staff
  participant S as Server
  participant O as Owner
  St->>S: sell card (in_stock → sold)
  B->>S: GET /q/{id}
  S-->>B: sold → "Set up your card"
  B->>S: card code + Turnstile
  S-->>B: claim ticket (HttpOnly, 30 min)
  B->>S: ticket + email, password, name, business, phone
  S->>S: pending user (Argon2id), claim, card claim_pending, sign-up counted
  S-->>B: "Waiting for approval" (same answer for an existing email)
  S-->>O: "new sign-up" email
  O->>S: approve (password step-up)
  S-->>B: approval email with 6-digit code
  B->>S: email + password
  S-->>B: pending-verification session
  B->>S: approval code
  S->>S: code used, email verified, card active, binding written (permanent), full session
  B->>S: choose type → build page → publish
  Note over S: other customers scanning /q/{id} now get 302 → /p/{slug}
```

---

## 5. Permanent binding: how "never changes" is enforced

The rule is checked in the database, not only in code, so a bug or a hand-written query cannot break it.

```sql
-- one QR per page, one page per QR
ALTER TABLE profiles ADD CONSTRAINT profiles_qr_unique UNIQUE (qr_id);

-- account_id can be set once and never changed or cleared
CREATE FUNCTION qr_binding_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.account_id IS NOT NULL AND NEW.account_id IS DISTINCT FROM OLD.account_id THEN
    RAISE EXCEPTION 'QR % is permanently bound', OLD.public_id;
  END IF;
  IF OLD.status = 'retired' AND NEW.status <> 'retired' THEN
    RAISE EXCEPTION 'retired QR % cannot be reused', OLD.public_id;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER qr_binding_guard BEFORE UPDATE ON qr_codes
  FOR EACH ROW EXECUTE FUNCTION qr_binding_guard();

-- QR rows are never deleted
REVOKE DELETE ON qr_codes FROM app_user;
```

- **Damaged or lost card**: the owner runs *Replace card* (step-up, reason required). The old QR becomes `retired`
  (scanning shows "no longer active"), a new in-stock QR is bound to the same account, and both actions go to the audit
  log. The account keeps its page and analytics. This is the only way the QR for an account can change, and the old one
  can never point anywhere else.
- **Reliability** (works every scan):
  - `/q` and `/t` are small route handlers with one indexed lookup, an in-process cache (60 s, cleared on publish,
    suspend and replace card), and no page rendering.
  - Shared-link beacons (`POST /api/events`), `/go/{slug}/{linkId}`, Gaadi Hatao alerts and star ratings read only the
    live page's kind, links, the car's messages and plate and the star rating setting (not the whole published JSON), cached in-process 60 s per slug and
    cleared together with the scan cache (publish, suspend, reactivate, replace, switch off/on, add cards, erase).
  - Nginx serves them before anything else; the Next.js process runs under `systemd` with auto-restart.
  - Uptime check every minute on a known QR; alert the owner by email if it fails twice.
  - Daily encrypted database backups, kept off the server; restore tested monthly.
  - The domain must be renewed automatically (a lapsed domain breaks every printed QR). Calendar reminder 60 days before.

---

## 6. Accounts, sign-in and sessions

| Item | Users (shopkeepers) | Console accounts (superadmin, admin) |
|---|---|---|
| Sign-up | Only from a sold card: card code → email + password → owner approval → approval code (section 4). No sign-up page, no owner-created logins. | The first superadmin from the server command line (`owner:create`); then a superadmin invites admins (email link) and superadmins (email link after a code emailed to the superadmin) |
| Sign-in | Email + password | Email + password, or a passkey (optional); no authenticator code since 31 Dec 2026 |
| Password rules | 15–128 characters, spaces allowed, no composition rules, no forced expiry, checked against common and breached passwords (Have I Been Pwned, k-anonymity) and against the email, name and business name | 15+ characters, same checks |
| Password storage | Argon2id, m = 19 MiB, t = 2, p = 1 (OWASP minimum), unique salt per hash | same |
| Forgot password | Email link, 1 hour, single use, token stored hashed; all sessions revoked after the reset | Same email link (as built, section 0), opening the console's reset page; every session of the account is revoked and the account is emailed; then sign in with email + the new password |
| Session cookie | `__Secure-` prefixed, `HttpOnly`, `Secure`, `SameSite=Strict` (built; the plan said Lax, section 0) | same, `SameSite=Strict` |
| Session length | 30 days | 7 days (sensitive actions still ask for the password) |
| Sensitive actions | Change password needs the current password | Step-up: the password again within 10 min (approve, resend code, export, replace card, account changes); adding a superadmin, or disabling, removing or demoting another one: a 6-digit code emailed to the acting superadmin |
| Revocation | All sessions revoked on password reset, suspend or email change; other sessions on password change | Same, plus all sessions revoked when a superadmin disables or removes the account; Sign out everywhere button |

### 6.1 Better Auth configuration (users)

```ts
emailAndPassword: {
  enabled: true,
  disableSignUp: true,                    // accounts are created only inside the card sign-up transaction
  requireEmailVerification: true,         // set true by the approval code (it proves the inbox)
  minPasswordLength: 15,
  maxPasswordLength: 128,
  password: { hash: argon2idHash, verify: argon2idVerify }, // @node-rs/argon2, m=19456, t=2, p=1
  resetPasswordTokenExpiresIn: 60 * 60,   // 1 hour
  revokeSessionsOnPasswordReset: true,
  sendResetPassword: ({ user, url }) => { void queueEmail(user.email, "reset", url) }, // not awaited: no timing leak
},
plugins: [cardAuth() /* users: sign-in/account, verify-approval, resend-approval */, passkey() /* console accounts */],
// built: no haveIBeenPwned() plugin; the breached-password check is part of the password policy (section 0)
// since 31 Dec 2026: no twoFactor() plugin; console accounts sign in with email + password (section 0)
```

- **Sign-in** answers "Email or password is incorrect." for an unknown email and a wrong password, and always runs one
  password hash so the timing is the same. The account state (waiting for approval, paused, approval code still
  needed) is shown only after the right password. Until the approval code is entered, the password opens only the
  code screen (section 4, step 5).
- **Forgot password** always answers "If there's an account for this email, we sent a link". Only activated, approved
  accounts and approved console accounts with a verified email (link to `/ar-hq/reset-password`, section 0) get a link. The reset page reads the token once, removes it from the address bar, and is served with
  `Referrer-Policy: no-referrer` and `Cache-Control: no-store`. Better Auth checks the new password before it spends
  the token, so a rejected password leaves the link usable.
- **Change password** needs the current password and revokes the other sessions (`revokeOtherSessions: true`).
- Sessions live in PostgreSQL and are checked on every server action, route handler and data read. `proxy.ts` only does
  fast redirects; it is **not** the security check (Next.js advisories in 2025–2026 showed proxy/middleware checks can be
  bypassed).
- Every query for user data filters by the session's user id **and** PostgreSQL Row-Level Security enforces it, with the
  app connecting as a non-owner role that sets `app.user_id` per transaction.
- Use the current patched releases at build time (built with, checked 22 Dec 2026: `next` 16.5.3, `better-auth`
  1.7.31, `drizzle-orm` 0.45.4, `zod` 4.6.7, `@node-rs/argon2` 2.2.2) and re-check advisories before go-live.

### Roles

| Role | Can | Cannot |
|---|---|---|
| superadmin (`users.role = 'owner'`) | everything, including Accounts (add, disable, remove admins and superadmins) and the audit log | remove or demote the last superadmin; go over 2 superadmins |
| admin (`users.role = 'staff'`, as built 31 Dec 2026) | the whole console: sign-ups, cards, batches, shops, pages, Security | Accounts and the audit log (403 `superadmin_required`); at most 2 admins |
| `user` | edit their own page, see their own analytics and QR | anything else |

The Sell step and the shop-counter `staff` role are gone (FEAT-0); the `staff` value now means admin.

---

## 7. Owner console

- Lives at a non-public path (`OWNER_BASE`, now `/ar-hq`), answers 404 without an owner session, `noindex`, not in
  `robots.txt`. The path is not a secret we rely on; all checks are server-side.
- Optional and recommended: Nginx `allow`/`deny` so the console only answers from the shop's and owner's IP addresses.
- Login (as built, 31 Dec 2026): Turnstile, then email + password (`POST /api/auth/sign-in/email`), or a passkey. No
  authenticator code. 5 failures per 15 min per IP; 10 per hour per account locks the account for 1 hour and emails
  it. A new session id on every sign-in.
- Step-up: the password again (`POST /api/owner/step-up {password}`), valid 10 minutes for that session. 5 attempts per
  15 min per IP; 10 wrong per hour per account refuse step-up for 1 hour and email the account.
- **Accounts** (superadmin only, `/ar-hq/accounts`): at most 2 admins and 2 superadmins, and always one approved
  superadmin. The caps are checked by the database trigger `console_seat_guard` under an advisory lock, so parallel
  requests can't pass them. *Add admin* (step-up) emails a set-password link (24 h, single use, stored as a keyed hash,
  removed from the address bar, `no-referrer`, creates no session; resend once a minute and 5 a day; 20 checks per
  hour per network; 5 rejected passwords expire the link, and *Resend invite* sends a new one; an outage of the
  breached-password check doesn't count). *Add superadmin* and *Make superadmin* email a 6-digit code to
  the acting superadmin (10 min, 5 tries, single use, bound to that session and to the stored request; one new code a
  minute, 5 an hour; 10 confirms per 15 min per network); the right code sends the invite or promotes the admin.
  *Disable*, *Remove* and *Make admin* on **another superadmin** use the same email code (the direct routes answer
  403 `otp_required`), because with email + password sign-in a password step-up adds nothing against a stolen
  password; afterwards that account and every active superadmin get an email saying what changed, by whom and when.
  Resend, cancel and enable, and disable and remove of an admin (or of your own account), need step-up. Disable and remove end the account's
  sessions in the same transaction; remove anonymises the row like an erasure.
- Every login, approval, rejection, export, replacement, password change and console account action is written to an
  **append-only audit log** (insert-only table, no update or delete grants).
- New-device login sends that account an email with time, IP and device; a password change or reset sends
  `owner_password_changed`.

### Batch generation and printing

- A batch is up to 5,000 codes, created by a background job (pg-boss on PostgreSQL) in one transaction.
- The **print file** (PDF for the printer + CSV for the print shop) is the only place plain card codes ever exist:
  - built in memory and encrypted with AES-256-GCM at rest while waiting;
  - downloadable **once**, within 24 hours, after step-up; then deleted, and only the HMACs stay;
  - the console never shows card codes on screen. The plain *Export list* (IDs and links) has no codes.
- Lost or expired print file: make a new batch. The unused cards of the old batch are never printed, so they can
  never be set up.
- Approval codes are never in a print file; they are created one at a time at approval and exist in plain text only
  in the approval email.

---

## 8. Threat model

| # | Who / what | Attack | Controls |
|---|---|---|---|
| 1 | Passer-by in the shop | Scans a card on the shelf and tries to set it up | Unsold cards (`in_stock`) show "Not activated yet" and accept no code, even if the panel is scratched. |
| 2 | Passer-by | Photographs a card's front, waits until it is sold, then signs up first | Needs the card code under the scratch-off panel on the back, which they never saw. Staff don't sell cards with a scratched panel. |
| 3 | Attacker online | Guesses card codes | 40-bit codes checked per card: 5 wrong → 30-minute lock, 10 wrong in total → card On hold and owner emailed; per-IP and global limits; Turnstile; one generic error. |
| 4 | Attacker online | Guesses QR IDs to find valid ones | 60-bit IDs, identical "not valid" response, unknown-ID lookups limited per IP, then Turnstile. |
| 4a | Scraper | Guesses page addresses (`/p/{slug}`, slugs come from business names) to collect Gaadi Hatao owners' names and numbers | As built (Dec 2026 security review): `/p/{slug}`, `/go/{slug}/…`, `POST /api/alerts/{slug}` and `POST /api/reviews/{slug}` count addresses without a live page per network. After 60 in 10 minutes, until the window ends, that network needs a **page marker** for each address: `/p` shows a Turnstile check for every slug, real or not, and `/go`, alerts and star ratings answer 404. Card scans are exempt: `/q`, `/t` and `/setup/{id}/open` set the marker (HMAC of slug, network and expiry, 1 hour, cookies scoped to `/p/{slug}`, `/go/{slug}`, `/api/alerts/{slug}` and `/api/reviews/{slug}`) on their redirect to the page, so every scan still opens its page, links, alerts and star rating. A passed check (`POST /api/pages/verify`) sets the marker for that one slug only. Vehicle pages are `noindex`. |
| 5 | Two people | Race to sign up on the same card | Row lock + state check in one transaction; only one sign-up per card can wait. |
| 6 | Bot or passer-by | Sends many sign-up requests | No open sign-up anywhere. Each card needs its code, allows 3 sign-ups in total (then On hold) and 1 waiting at a time; per-IP limits and Turnstile; every sign-up still needs owner approval and the emailed code. |
| 6a | Attacker | Signs up with someone else's email (pre-account hijacking) | The approval code works only after the right password, so the inbox owner can't be tricked into activating it, and the attacker can't activate it without the inbox. Password reset only works on activated accounts. |
| 6b | Card holder | Uses a card code with an email that already has an account | Same "waiting" screen, card stays `sold`, the existing account is untouched and its owner is emailed. |
| 7 | Attacker | Email bombing (approval codes, reset links) | Approval-code resend once a minute and 5 per day per account (and only after the right password); 3 reset links per email per hour; per-IP limits; Turnstile. |
| 8 | Attacker | Guesses or sprays passwords (credential stuffing) | 15-character minimum, breached-password check, Argon2id, 5 failures per 15 min per account and per IP then lock 15 min and email the user, Turnstile after 3 failures, global circuit breaker. Console accounts (as built): Turnstile on every sign-in, 5 failures per 15 min per IP, 10 per hour per account then a 1-hour lock and an email; without an authenticator a known password opens the console by itself (trade-off in RUNBOOK section 10). |
| 8a | Attacker | Steals or reuses a reset link | Random 32-byte token, stored hashed, 1 hour, single use, `Referrer-Policy: no-referrer`, removed from the address bar, all sessions revoked after reset, user emailed "your password was changed". |
| 9 | Attacker | Finds out which emails have accounts | Same answer and timing for every email on sign-in, card sign-up and forgot password. State is shown only after the right password. |
| 10 | Attacker | Steals a session | `HttpOnly` cookies, nonce-based CSP, no user HTML, short owner sessions, revoke on suspend. |
| 11 | Attacker site | CSRF on actions | Server Actions' built-in Origin check (keep Next.js patched: an `Origin: null` bypass was fixed in 2026), SameSite cookies, Origin check on route handlers too. |
| 12 | Logged-in user | Edits someone else's page or reads their analytics (IDOR) | Ownership check in every handler + PostgreSQL RLS. IDs are never taken from the client for ownership. |
| 13 | Attacker | Finds and attacks the owner console | 404 without a console session, optional IP allowlist, Turnstile, email + password (passkey optional; no TOTP since 31 Dec 2026), lockout, new-device alerts, password step-up for sensitive actions, an emailed code to add a superadmin. |
| 14 | Insider (admin) | Adds accounts, raises their own role or reads the audit log | Accounts, the superadmin code and the audit log answer 403 to admins; roles and account ids never come from a request body; at most 2 admins and 2 superadmins, enforced by a database trigger; every console account action is audited. A disabled or removed account is signed out at once. |
| 15 | Leaked database | Card codes, approval codes, passwords | Codes are HMAC'd with a pepper outside the DB; passwords Argon2id; reset tokens hashed; backups encrypted. |
| 16 | Scammer | Sticks a fake QR over a real one (quishing) | Domain printed on the card; pages only on `desintotap.in`; no login is ever asked on a scanned page except the card set-up; tamper-evident lamination; tell buyers to check the domain. Consider registering obvious look-alike domains. |
| 17 | Scammer | Rewrites an NFC tag to a scam link | Tags permanently locked after writing; optional NTAG 424 DNA. |
| 18 | Attacker | Clones an NFC tag | A clone points to the same real page (harmless). With NTAG 424 DNA, clones fail verification. |
| 19 | Attacker | Inflates scan or click counts | Server-side counting with bot/prefetch filtering, per-IP caps, unique-visitor counts (section 10). |
| 20 | Attacker | Floods the server (DoS) | Nginx `limit_req`/`limit_conn`, cached public pages, small redirect handlers. The Cloudflare proxy is not supported by the shipped Nginx config (DNS records stay "DNS only"); see section 13. |
| 21 | Attacker | Uploads a malicious image | Type sniffing, 2 MB cap, re-encode with `sharp` (strips metadata), random names, served with `nosniff`. |
| 22 | Attacker | SSRF through the AI builder | Fetch on the server only, HTTPS only, block private IP ranges after DNS resolution, size and time limits. |
| 23 | Harasser | Spams a car owner via Gaadi Hatao | 3 alerts per QR per IP per 10 min, 30 per QR per day, Turnstile after the first; visitors only pick one of the owner's preset messages, so no free text reaches the owner's inbox. As built (client decision, 24 Dec 2026): the owner's name and number are shown on the page with *Call driver*, so calls and messages to that number are outside these limits; vehicle pages are `noindex`. |
| 23a | Harasser or bot | Uses up the shared Resend quota with alerts so approval codes and reset links stop | At most 50 alert emails per UTC day across all cars (half the free plan's 100), counted per calendar day so the budget resets with Resend's quota at 00:00 UTC; over that the alert is counted but not emailed and the visitor is told to call. Alert emails older than 1 hour are dropped, not sent after a quota pause. |
| 24 | Attacker | Open redirect via `/q` | Redirect target built only from the database (`/p/{slug}`). |
| 25 | Owner mistake | Approves a fraud sign-up | As built: the review shows the name, the mobile number (tap to call; the owner calls before approving), the email, card ID and batch, request time, device and the request count on the card; no IP country (decision, section 0); *Hold card* and *Cancel approval* can recover; audit log. |

---

## 9. Rate limits

Two layers: **Nginx** (`limit_req`, coarse, per IP) and **app** (`rate-limiter-flexible` with the PostgreSQL store,
per key). Every limit answers `429` with `Retry-After` and a plain message. Numbers are starting values and live in one
config file.

| Endpoint | Key | Limit | When exceeded |
|---|---|---|---|
| `GET /q/:id`, `/t/:id` | IP | 120 / min (Nginx) | 429 |
| unknown QR IDs | IP | 20 / 10 min | Turnstile page, then 429 |
| unknown page addresses (`/p`, `/go`, alerts and star ratings together, as built) | IP | 60 / 10 min | until the window ends: `/p` shows a Turnstile check for every address, `/go`, alerts and star ratings answer 404; card scans are exempt (page marker) and a passed check opens one address |
| robot checks `POST /api/scan/verify` and `POST /api/pages/verify` together (as built) | IP | 30 / 10 min | 429 |
| `POST /api/claim/signup` | card | 1 waiting at a time, 3 in total | "being set up" screen; then card `held` |
| | IP | 5 / hour, 20 / day | 429 |
| | email | 3 / day | same answer, nothing recorded |
| | global | 100 / hour | Turnstile forced for everyone, owner alerted |
| `POST /api/auth/verify-approval` | code | 5 wrong | code dead, user asks for a new one |
| | IP | 10 / hour | 429 |
| approval code resend | account | 1 / min, 5 / day | wait message |
| user sign-in | account | 5 wrong / 15 min | locked 15 min, user emailed |
| | IP | 20 wrong / hour | Turnstile, then 429 |
| | global | 500 wrong / hour | Turnstile forced for everyone, owner alerted |
| forgot password | email | 3 / hour | same answer, nothing sent |
| | IP | 10 / hour | 429 |
| reset password | token | 5 tries | token dead |
| change password (as built) | account | 5 wrong current passwords / 15 min | 429 |
| console sign-in (superadmin, admin) | IP | 5 / 15 min | 429 |
| | account | 10 / hour | locked 1 hour, account emailed |
| console step-up password (as built) | IP | 5 / 15 min | 429 |
| | account | 10 wrong / hour | step-up refused 1 hour, account emailed |
| console invite link check + accept (as built) | IP | 20 / hour | 429 |
| | link | 5 rejected passwords (a breach-check outage not counted) | link expired; *Resend invite* sends a new one |
| console invite resend (as built) | invited account | 1 / min, 5 / day | wait message |
| superadmin email code (as built) | acting superadmin | 1 / min, 5 / hour sent; 5 wrong tries per code, 10 min | wait message; code dead |
| | IP | 10 confirms / 15 min | 429 |
| profile save | user | 60 / min | 429 |
| `POST /api/me/publish` (as built) | user | 10 / min, 200 / day | 429 |
| image upload | user | 20 / hour, 50 MB total | 429 |
| AI builder | user | 10 / day | message |
| Gaadi Hatao alert | QR + IP | 3 / 10 min | 429 |
| | QR | 30 / day | owner told alerts are paused |
| | all cars (alert emails) | 50 / UTC day (as built) | alert counted, not emailed; visitor told to call the driver |
| star rating `POST /api/reviews/{slug}` (as built) | page + visitor hash | 20 / 10 min | 429 |
| | IP | 60 / hour | 429 |
| | page + visitor hash | 1 stored per 10 min | same answer, not stored |
| `POST /api/events` | IP | 300 / hour | dropped |

Behind Nginx, the client IP comes from `X-Real-IP` set by Nginx only; the app ignores any `X-Forwarded-For` it did not
set.

"IP" means one IPv4 address, or one IPv6 **/64**: a home or phone connection gets a whole /64, so keying on the full
IPv6 address would let it rotate past every per-IP limit. Nginx (a `map` to a /64 key) and the app
(`src/server/http/ip.ts`) both key IPv6 clients this way, and the IP hashes for unique visitors and the audit log use
the same key.

An unknown QR ID is counted once per scan: `/q` and `/t` count it and hand `/setup/{id}` a short signed marker cookie,
so the page does not count the same scan again. `/setup` opened directly counts it itself.

A scan of a card with a published page is never stopped by the unknown page address limit. `/q` and `/t` redirect to
`/p/{slug}` with a signed **page marker** (HMAC of the slug, the network key and an expiry, 1 hour) in four cookies
scoped to `/p/{slug}`, `/go/{slug}`, `/api/alerts/{slug}` and `/api/reviews/{slug}`; `/p`, `/go`, alerts and star ratings skip the limit when the marker is
valid for their slug. `/setup/{id}` sends a card that went live while it was open through `/setup/{id}/open` (a page
can't set cookies), which adds the marker and counts no scan. A marker needs a valid 60-bit card id, so it reveals no
new address. A shared link on a network over the limit gets the Turnstile check on `/p`; passing it sets the marker for
that one address and leaves the counter as it is.

---

## 10. QR scan and NFC tap tracking

The client asked to show scans and taps only if they can be counted properly. They can, with these rules:

- **Counted on the server** at `/q/{id}` (QR) and `/t/{id}` (NFC). No JavaScript involved, so ad blockers and closed
  tabs do not lose counts. The two media use different URLs, so a scan is never mistaken for a tap.
- **Not counted**: `HEAD`/`OPTIONS`; requests with `Sec-Purpose: prefetch` or `Purpose: prefetch` (browser
  speculative loads); known bots and link-preview fetchers (WhatsApp, facebookexternalhit, Telegram, Slack, Twitter/X,
  Discord, Google, Bing and others in a maintained list); requests from our own monitoring.
- **Two numbers**: *Scans* (all counted requests) and *Unique scanners* (one per visitor per code per day, using
  `visitor_hash = HMAC(daily_salt, ip + user_agent)`; the salt rotates daily and raw IPs are not stored).
- **Debounce**: the same visitor hitting the same code within 30 seconds counts once (double scans, camera re-reads).
- **Why sharing does not inflate counts**: `/q` and `/t` redirect to `/p/{slug}`, so the address people copy and share
  is the page address, counted separately as *Shared link*.
- **Honest limits** (shown as a small "How we count" note in the dashboard):
  - A scan the person never opens (they dismiss the camera prompt) is not a visit and is not counted.
  - Some security scanners look like browsers; the list catches most. Unique counts are the better number for these.
  - NFC counts are accurate only if tags are written with the `/t/` link and locked. Unlocked or wrongly written tags
    count as QR scans or not at all.
- **Button clicks**: `https` links (website, Instagram, WhatsApp `wa.me`, Maps) go through `/go/{slug}/{linkId}`, a server
  redirect counted the same way. `tel:` and `mailto:` links cannot be redirected reliably, so they are counted with a
  first-party beacon and labelled "approximate" in the dashboard.

**Decision: ship QR scans, NFC taps, unique visitors and https button clicks. Label phone and email clicks as
approximate.**

---

## 11. Data model (core tables)

```text
users            id uuid pk, email citext unique, name, phone, role (owner|staff|user),
                 status (pending|approved|suspended|rejected), kind (menu|personal|business|vehicle|null),
                 email_verified bool, created_at, approved_at, approved_by, activated_at
batches          id, name, size, design jsonb, created_by, created_at, print_file_downloaded_at
qr_codes         id uuid pk, public_id char(12) unique, batch_id fk,
                 status (generated|in_stock|sold|claim_pending|approved|active|held|suspended|retired),
                 card_code_hmac bytea, card_code_version int,
                 sold_at, sold_by fk users, claim_id fk, account_id fk users (set once),
                 code_fails_in_row int, code_fails_total int, locked_until, signups_used int, created_at
claim_tickets    token_hash pk, qr_id fk, expires_at (30 min)          (after the right card code)
claims           id uuid pk, qr_id fk, user_id fk, email, name, business, phone,
                 status (pending|approved|rejected|activated),
                 ip_hash, user_agent, created_at, decided_at, decided_by, decision_note
approval_codes   id uuid pk, user_id fk unique, code_hmac bytea, expires_at, tries int, sent_at, used_at
                 (one live code per account; resend replaces it)
account, verification   (Better Auth: Argon2id password hash in account.password; reset tokens in verification)
profiles         id uuid pk, user_id fk unique, qr_id fk unique, slug unique, kind,
                 draft jsonb (validated), draft_updated_at,
                 published jsonb (validated, null until first publish), published_at, published_version int
scan_events      id bigserial, qr_id, medium (qr|nfc), visitor_hash, device_class, created_at   (90 days)
link_events      id bigserial, profile_id, link_id, kind, visitor_hash, approximate bool, created_at (90 days)
daily_stats      profile_id, day, views, visitors, qr_scans, nfc_taps, clicks   (kept)
audit_log        id bigserial, actor_id, action, target, ip_hash, meta jsonb, created_at  (insert-only)
sessions, verifications, two_factor, passkeys   (Better Auth tables)
rate_limits      (rate-limiter-flexible table)
```

- All user-owned tables have RLS policies on `user_id = current_setting('app.user_id')::uuid`.
- `profiles.draft` and `profiles.published` are validated with the same zod schema the frontend uses, with length caps
  on every field.

### 11.1 Draft and published versions

The editor and the live page must never disagree about what "live" means. The rule:

- **The editor changes only `draft`.** `PUT /api/me/profile` saves the draft (session + ownership + zod) and sets
  `draft_updated_at`. Visitors never see the draft.
- **Publish copies `draft` to `published`.** `POST /api/me/publish`, in one transaction: lock the profile row
  (`SELECT … FOR UPDATE`), re-validate the draft with zod, check every media id in it belongs to this user, check the
  account is `approved` and the QR is `active`, copy it to `published`, set `published_at = now()`, increment
  `published_version`, write the audit log.
- **The live page shows only `published`.** `/p/{slug}` is rendered on the server from `profiles.published`; if it is
  null, the page answers 404 (or the "Coming soon" screen from section 4, step 1, when reached via `/q`). It never reads
  the draft and never trusts anything stored in the browser.
- **Changes show up at once.** After publishing, call `revalidateTag("profile:{id}")` (the `/p/{slug}` render is cached
  with that tag) and clear the `/q` and `/t` in-process cache entry for this QR, so the next scan opens the new version.
  Acceptance: publish, then scan the QR on another phone within 5 seconds and see the change.
- **The dashboard tells the truth.** `GET /api/me/profile` returns `{ draft, published_at, has_unpublished_changes }`
  (`draft_updated_at > published_at`, or no published version yet). The dashboard shows "Not published yet" or
  "Live", and the editor's preview is labelled as the draft.
- **Slug**: assigned on the server at approval (from the business name, made unique). Users cannot pick another user's
  slug; changing the slug later is a separate owner-checked action, and the old slug keeps redirecting.
- **Suspended accounts**: the live page answers "This page is no longer active." Publishing is refused.

The demo today stores both versions in the browser (`src/lib/draft.ts`: `publishDraft`, `loadPublished`,
`hasUnpublishedChanges`) and the live page reads them on the client (`src/components/templates/live-profile.tsx`).
That is demo-only: it works only in the browser that published. The backend replaces both with the rules above and
removes the client-side read from `/p/{slug}`.

---

## 12. Endpoints

As built (route handlers in `web/src/app/**/route.ts`). Every mutation checks `Origin` (403 otherwise); JSON answers
are `no-store`; bodies are strict zod objects (unknown fields → 400). "Step-up" = the account's password within the
last 10 minutes (`403 {code:"step_up_required"}` until then). "Owner" below means a console session (superadmin or
admin); "superadmin" routes answer 403 `{code:"superadmin_required"}` to admins and 404 to everyone else.

| Method | Path | Who | Notes |
|---|---|---|---|
| GET, HEAD | `/q/{id}`, `/t/{id}` | anyone | 302 to `/p/{slug}` with the page marker (active + published) or to `/setup/{id}` (everything else, unknown ids too); counts scans and taps; 429 after 60 unknown ids per IP in 10 min |
| GET | `/setup/{id}` | anyone | server-rendered state screen (section 4 step 1); the sign-up form only for a card In stock; an active, published card goes on to `/setup/{id}/open` |
| GET, HEAD | `/setup/{id}/open` | anyone | the same answers as `/q/{id}` (302 to `/p/{slug}` with the page marker, or to `/setup/{id}`), unknown ids counted the same way; counts no scan |
| POST | `/api/scan/verify` | anyone + Turnstile | clears the unknown-id soft limit for this IP; 429 over 30 checks in 10 minutes per IP (shared with `/api/pages/verify`) |
| POST | `/api/pages/verify` | anyone + Turnstile | `{slug}`: sets the page marker for that slug and this IP (the `/p` check after 60 unknown page addresses); the same `{ok: true}` for every slug; the counter stays; 429 over 30 checks in 10 minutes per IP (shared with `/api/scan/verify`) |
| POST | `/api/claim/signup` | anyone + Turnstile | `publicId` of a card in stock, email, password, name, phone (required), business (optional), `consent: true` (400 without it) → `{ok:true}` padded to ≥ 1.2 s, same answer for every email; 409 with one text for any card that can't take a request |
| POST | `/api/auth/sign-in/account` | anyone | **user** sign-in: `{ok}` + session, or `{state: pending \| blocked \| needs-code}` after the right password only; Turnstile after 3 failures |
| POST | `/api/auth/verify-approval`, `/api/auth/resend-approval` | pending-verification cookie | 6-digit approval code → card active, permanent binding, full session; resend once a minute, 5 a day |
| POST | `/api/auth/request-password-reset` | anyone + Turnstile (header) | always the same answer; only activated user accounts and approved console accounts get the 1-hour link |
| POST | `/api/auth/reset-token-valid`, `/api/auth/reset-password` | token | check (does not spend) and reset; all sessions revoked |
| POST | `/api/auth/change-password` | user or owner session | current password + policy; other sessions revoked; 429 after 5 wrong current passwords in 15 minutes |
| POST | `/api/auth/sign-in/email` | console account + Turnstile (header) | **console** sign-in (superadmin or admin): email + password creates the session; or `/api/auth/passkey/*`. `/api/auth/two-factor/*` no longer exists (404) |
| GET, POST | `/api/auth/get-session`, `/api/auth/sign-out`, `/api/auth/revoke-sessions` | session | Better Auth session endpoints ("Sign out everywhere") |
| GET | `/api/me` | user | own account (no ids taken from the request) |
| GET, PUT | `/api/me/profile` | user | own **draft** only; GET returns `{draft, publishedAt, hasUnpublishedChanges, slug}`; PUT `{draft}` returns only `{publishedAt, hasUnpublishedChanges, slug}` (no draft echo, review #4) |
| POST | `/api/me/onboarding`, `/api/me/reset-kind` | user | pick the page type and template; reset it (draft cleared, live page stays) |
| POST | `/api/me/publish` | approved user, active card | copies draft → published, expires the `/p/{slug}` cache and the `/q` cache (section 11.1); 429 over 10 a minute or 200 a day |
| POST | `/api/me/media` | user | image upload (2 MB, sniffed, re-encoded WebP); `GET /media/{uuid}.webp` serves it |
| POST | `/api/me/ai-prefill` | user | SSRF-safe website read + DeepSeek when a key is set, else the built-in pre-fill; 10 a day |
| GET | `/api/me/analytics?days=7\|30\|90` | user | own stats only |
| GET, POST | `/api/me/deletion-request` | activated user | `{open, createdAt}`; POST `{reason?}` records one open request (a second call returns it), emails the owner; 3 a day |
| GET, HEAD | `/go/{slug}/{linkId}` | anyone | counted 302 to the published https link; after 60 unknown page addresses per IP in 10 min (with `/p` and alerts), 404 unless the visit has the page's marker (card scan or passed check) |
| POST | `/api/events` | anyone | page-view beacon (shared links) and approximate tel:/mailto: clicks; always 204 |
| POST | `/api/alerts/{slug}` | anyone, Turnstile from the 2nd alert | Gaadi Hatao alert, emailed to the car owner; `{ok: true, delivered}` (section 0); unknown addresses count toward the same 60 per IP in 10 min; over it, 404 unless the visit has the page's marker |
| POST | `/api/reviews/{slug}` | anyone, Turnstile on every rating | star rating on a Business or QR Menu page with the block on: `{stars, message?, turnstileToken}`; 4-5 stars `{ok: true, redirect}` (the published Google review link or null), 1-3 stars `{ok: true}` with the optional note (no Google link on that path); one stored per visitor per minute; bots and prefetch not stored; unknown addresses count toward the same 60 per IP in 10 min; over it, 404 unless the visit has the page's marker |
| GET | `/api/me/reviews[?before=<id>]` | user | own ratings only: `{summary?, feedback, next}` (summary on the first page; 1-3 star notes newest first, 20 per page) |
| POST | `/api/owner/step-up` | owner | `{password}` → 10-minute step-up for this session |
| GET, POST | `/api/owner/admins` | superadmin (+ step-up for POST) | list console accounts and seats; POST `{name, email}` invites an admin (409 `admin_limit`) |
| POST | `/api/owner/admins/{id}/resend-invite`, `/cancel-invite`, `/disable`, `/enable`, `/remove`, `/demote` | superadmin + step-up | console account changes; disable and remove end its sessions; 409 `last_superadmin` / `admin_limit` / `superadmin_limit`; 403 `otp_required` for disable, remove and demote of another superadmin |
| POST | `/api/owner/superadmins/start`, `/api/owner/admins/{id}/{promote\|disable\|remove\|demote}/start` | superadmin | `{kind: "invite", name, email}`, or no body for the change to account `{id}` (the target comes only from the URL; disable, remove and demote only for another superadmin) → 6-digit code emailed to the acting superadmin, `{ok, expiresIn: 600, resendIn: 60}` |
| POST | `/api/owner/superadmins/confirm` | superadmin, same session | `{code}` → runs the stored request (`{ok, action, id}`); 400 `otp_wrong` with `triesLeft`, `otp_dead`, `otp_invalid` |
| POST | `/api/console/invite/check`, `/api/console/invite/accept` | invite token | `{token}` → `{ok, email, name, role}`; `{token, password}` sets the password (policy, Argon2id), account approved, no session; one 400 `invite_invalid` for unknown, used and expired links; 20 per hour per network |
| GET | `/api/owner/me`, `/overview`, `/users`, `/codes`, `/businesses`, `/audit` (superadmin only), `/batches`, `/batches/{id}` | owner (404 for anyone else) | console data; never approval codes. `/codes` active rows have owner, page type, `switchedOff` and 30-day scans and visitors; `/businesses` rows have 30-day traffic, cards and page problems |
| GET | `/api/owner/analytics?days=7\|30` | owner | platform traffic: totals, daily series, top 5 shops by views |
| GET | `/api/owner/users/{id}`; `/api/owner/users/{id}/analytics?days=7\|30\|90` | owner | shop details (account, cards, page, sign-ins without IP, timeline); the shop's own analytics report. 404 for unknown ids and non-shop accounts |
| GET | `/api/owner/batches/{id}/export` | owner + step-up | CSV of printed IDs, links and statuses |
| POST | `/api/owner/batches/{id}/stock` | owner | every waiting card of a batch goes In stock, once its print file was downloaded |
| GET | `/api/owner/guide/{file}` | owner | console guide screenshots (`guide-assets/o-*.webp`), private |
| POST | `/api/owner/batches` | owner | new batch (1–5,000 cards), generated by the worker |
| POST | `/api/owner/batches/{id}/print-file` | owner | ZIP (PDF of the card fronts + CSV of ids and links), built on request, downloadable again, 30 per hour |
| POST | `/api/owner/users/{id}/approve`, `/resend-code` | owner + step-up | approval code emailed (never returned) |
| POST | `/api/owner/users/{id}/cancel-approval` | owner + step-up | approved account that never entered its code deleted; card back In stock (or On hold after its last sign-up) |
| POST | `/api/webhooks/resend` | Resend (Svix signature with `RESEND_WEBHOOK_SECRET`) | hard bounces, complaints and Resend suppressions put the address on the suppression list (emails skipped, "Email bounced" in the console); 64 KB, 5-minute timestamp window, 120/min per IP, each delivery id once |
| POST | `/api/owner/users/{id}/reject`, `/hold`, `/suspend`, `/reactivate` | owner | sign-up decisions and account state |
| POST | `/api/owner/codes/{publicId}/deactivate`, `/release` | owner | an In stock card goes On hold; release puts a held card back In stock |
| POST | `/api/owner/codes/{publicId}/replace` | owner + step-up | `{newPublicId, reason, keepOld}`: an in-stock card becomes the shop's main card; the old one keeps working or is switched off (section 0) |
| POST | `/api/owner/codes/{publicId}/switch-off`, `/switch-on` | owner | one card of an approved shop off or back on; 409 `Activate the account first in Users.` for a suspended account |
| POST | `/api/owner/codes/{publicId}/reprint` | owner + step-up | `{copies: 1–50}` → ZIP of the card's front N times + CSV; active, not switched-off card of an approved shop |
| POST | `/api/owner/users/{id}/cards`; `/api/owner/users/{id}/cards/add` | owner + step-up | `{count: 1–50}` → ZIP of N new cards bound to the shop; `{publicId}` binds one in-stock card. 20 per owner per hour together with reprint |
| POST | `/api/owner/users/{id}/erase` | owner + step-up | `{confirm: "ERASE"}`, only with an open deletion request: cards retired, data deleted, account anonymised |

---

## 13. Stack and server setup

As built: everything below is set up by [`deploy/setup-server.sh`](../../deploy/setup-server.sh) and released with
`deploy/release.sh`; the step-by-step guide is [`deploy/RUNBOOK.md`](../../deploy/RUNBOOK.md).

- **App**: Next.js 16.5 on **Node.js 26 LTS**, `next start -H 127.0.0.1 -p 3000` under `systemd`
  (`designtotap-web`), plus the pg-boss worker (`designtotap-worker`), both as the non-root user `designtotap` with
  `NoNewPrivileges`, `ProtectSystem=strict` and only the media folder writable. Pin and update Next.js on every
  security release (2026 had several proxy-bypass, SSRF and DoS fixes). The Next.js image optimizer is off
  (`images.unoptimized`, `/_next/image` answers 404): no page uses it, and the December 2026 DoS advisories and the
  October 2026 SVG RCE all went through it.
- **Minimum versions** (as built, `deploy/lib.sh`): setup and every release stop on Node.js older than **26.15.1**
  (critical `JSON.parse` fix, CVE-2026-143945) or an Ubuntu `nginx` package older than **1.24.0-2ubuntu7.23**
  (USN-9159-1, USN-9182-1 with the HTTP/2 RCEs, USN-9796-1). Raise them with each security release.
- **npm** (as built, `web/.npmrc`): no dependency install scripts (`ignore-scripts=true`), and `npm install` /
  `npm update` take only versions at least 7 days old (`min-release-age=7`, npm 11.19+). A newer security fix is
  installed by exact version. A fix for a package another package pins goes in `overrides` in `web/package.json`:
  `ws` 8.23.4 (GHSA-rx28-c24h-x234, high), because `miniflare` (from `wrangler`, pulled in by
  `@opennextjs/cloudflare`) pins 8.23.1. Remove the override once `miniflare` ships a fixed `ws`.
- **Database**: **PostgreSQL 19**, listening on localhost only. App role `dtt_app` without DDL rights; migrations run
  as `dtt_migrator` from `/etc/designtotap/migrate.env`. Daily `pg_dump` + media encrypted with age, 14 kept,
  copied off the server with rclone (with `MEDIA_STORAGE=r2`, images are copied from the media bucket to the
  backups bucket with a read-only token, and again each month after the 31-day `media/` lifecycle rule deletes the
  copy); monthly restore test into a scratch database.
- **Libraries**: Drizzle ORM, Better Auth (email and password, passkey; no two-factor, admin or HIBP plugin, section 0),
  `@node-rs/argon2`, `rate-limiter-flexible`, zod, sharp, pg-boss, Resend (email), `qrcode` + pdf-lib for the print file.
- **Edge**: Nginx with TLS (Let's Encrypt, auto-renew), HTTP/2, TLS 1.3 0-RTT off (`ssl_early_data off`), `limit_req` zones, real-IP handling, gzip/brotli. The client IP is
  `$remote_addr`, so the free Cloudflare proxy is **not supported** as shipped: keep the DNS records "DNS only" (grey
  cloud), otherwise every visitor shares a Cloudflare edge IP and all per-IP limits are shared. Using the proxy later
  needs the commented `set_real_ip_from <Cloudflare ranges>; real_ip_header CF-Connecting-IP;` block in
  `deploy/nginx/designtotap.conf`, 80/443 open only to Cloudflare's ranges, and SSL mode Full (strict).
- **Headers**: HSTS, nonce-based CSP (`base-uri 'none'`, `object-src 'none'`), `X-Content-Type-Options`,
  `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy` (baseline already in `next.config.ts`). API answers
  carry `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'` (OWASP ASVS 5.0 3.4.3, 3.4.6).
- **VPS**: UFW (22 with keys only, 80, 443), `fail2ban` for SSH, unattended security upgrades, SSH password login off,
  root login off.
- **Secrets** in `/etc/designtotap/env` (mode 600, generated by `setup-server.sh`): `DATABASE_URL`,
  `BETTER_AUTH_SECRET`, `CARD_PEPPER`, `APP_SECRET`, `PRINT_FILE_KEY`, `TURNSTILE_SECRET`, `RESEND_API_KEY`,
  `RESEND_WEBHOOK_SECRET`, `DEEPSEEK_API_KEY`; the full list is [`deploy/env.example`](../../deploy/env.example). Never in git, never logged.
  The app refuses to start in production with test keys, placeholder secrets, http URLs or test overrides.

---

## 14. Monitoring and response

- Alerts to the owner's email: new sign-ups, a card locked or going `held`, the global failure circuit tripping, owner
  login from a new device, uptime check failing, backup failing, and (as built) the TLS certificate with fewer than
  14 days left, once per certificate: Let's Encrypt stopped sending expiry emails on 4 June 2025.
- Email delivery (as built): the worker sends one email at a time, at most 5 a second (Resend allows 10 requests a
  second per team). A Resend quota 429 (`daily_quota_exceeded`, `monthly_quota_exceeded`) pauses sending instead of
  spending the 8 retries: every email (approval codes included) waits until the reset (daily: 00:00 UTC; monthly:
  tried again every 6 hours), the console Overview shows "Emails are paused" with the number waiting, and the owner
  gets one email once sending works again. Addresses Resend reports as hard-bounced or complaining (signed webhook)
  are skipped and shown as "Email bounced" / "Email marked as spam" on the account. Gaadi Hatao alert emails share
  the same quota: at most 50 per UTC day across all cars, and the only kind dropped instead of sent late (older than 1 hour).
- Backups (as built): the off-server copy to a Cloudflare R2 bucket (bucket-scoped token, 30-day bucket lock, 90-day
  lifecycle rule, 31-day rule on `media/` for the R2 image copies) is a required go-live item (`deploy/RUNBOOK.md` step 13, checklist row 15). Media stays on the VPS
  disk and is inside every backup file.
- Logs: structured JSON, no card codes, no approval codes, no passwords or tokens, no full emails (hash or mask).
- Incident playbook: suspend account → revoke sessions → `held` the QR → check audit log → decide release or
  replacement.

---

## 15. Security testing before go-live

| Test | Pass when |
|---|---|
| Brute-force a card code with a script | locked after 5 wrong, `held` after 10, IP limited, same error throughout |
| Card code on an in-stock card | refused, no form shown |
| Open the sign-up endpoint without a claim ticket, or with an expired one | refused |
| Two parallel sign-ups on one card | exactly one sign-up exists |
| 4th sign-up on one card (after 3 rejections) | card `held`, refused |
| Cancel approval of an approved, not-activated account (as built) | needs step-up; account deleted, emailed code dead, card `sold` (or `held` after its last sign-up); refused for activated and pending accounts |
| Resend webhook with a bad signature, an old timestamp, or a repeated delivery id (as built) | refused, refused, applied once |
| Resend quota 429 (as built) | email kept and sent after the reset; no retry spent; owner alerted once |
| Gaadi Hatao alert (as built) | emailed to the owner's sign-in address; bounced address, 51st alert email of the UTC day (also when a window opened the evening before), or an alert email older than 1 hour: not sent, visitor told to call; scan shows the owner's name, number and a `tel:` Call driver link, page `noindex`, sign-in email not on the page; a non-phone number in the draft refused |
| 60 unknown page addresses from one network on `/p`, `/go` and alerts (as built) | there, `/p` shows the Turnstile check for every address, real or not (no owner name or number sent), `/go` and alerts answer 404, a forged marker changes nothing; a QR scan or NFC tap of a published card from that network still opens its page, its `/go` links and its alerts, and `/setup/{id}` of a published card hands over to `/setup/{id}/open` (marker, no scan counted); a passed check opens that one address only; other networks unaffected |
| `/_next/image`, API answer headers, release on an old runtime (as built) | 404; CSP `default-src 'none'`; setup and release stop below Node.js 26.15.1 or nginx 1.24.0-2ubuntu7.23 |
| Sign-up with an email that already has an account vs a new email | identical response; card unchanged in the first case |
| Sign in while waiting for approval | "Waiting for approval", no session for the dashboard |
| Use the approval code without the right password first | impossible (no endpoint accepts it without the pending-verification session) |
| 6 wrong approval codes; code after 7 days; code used twice | dead / refused |
| Forgot password on an account that hasn't entered its approval code | same answer, no email sent |
| Set a 14-character, a breached, or an email-based password | refused |
| Sign-in with unknown email vs wrong password | identical response and similar timing |
| 6th wrong password in 15 min | account locked, user emailed |
| Forgot password for unknown vs known email | identical response and timing; only the known, activated one gets an email |
| Reuse a reset link, or use it after 1 hour | refused |
| Old session after a password reset | rejected on the next request |
| Change `account_id` of an active QR in SQL | trigger raises an error |
| Reuse a retired QR | refused |
| Read another user's profile/analytics by changing ids | 404, RLS returns no rows |
| Edit the page, open `/p/{slug}` before and after Publish | before: old version; after: new version on another device within 5 s |
| Publish with a media id owned by another user, or from a suspended account | refused, nothing changes |
| Sign-in form with unknown vs known email | identical response and similar timing |
| Owner console without session, with user session | 404 both |
| Console sign-in with email + password, no authenticator (as built, 31 Dec 2026; `owner-auth.test.ts`) | session after the password, new session id, `/api/auth/two-factor/*` 404; unknown email vs wrong password identical; 6th failure from one network 429; 10 per account lock 1 hour + email; Turnstile required |
| Step-up with the password (`owner-auth.test.ts`) | wrong password 400 and counted; 10 wrong per account refuse step-up 1 hour + email; right one opens 10 minutes for that session only; audited |
| Admin calls Accounts, superadmin code or audit endpoints (`console-accounts.test.ts`) | 403 `superadmin_required`; shop user and signed-out 404; role and account id never read from the body |
| 3rd admin or 3rd superadmin, also with parallel requests (`console-seats.test.ts`, `console-accounts.test.ts`) | refused by the database trigger, exactly the cap exists |
| Demote, disable or remove the last superadmin (`console-seats.test.ts`) | refused (`last_superadmin`) |
| Reuse an invite link, use it after 24 h, or after a resend (`console-accounts.test.ts`) | same `invite_invalid` answer; no session created; token not in the address bar or any answer |
| Superadmin email code: 5 wrong, after 10 min, used twice, other session (`console-accounts.test.ts`) | dead / refused; the stored request can't be changed after sending |
| Disable, remove or demote another superadmin without the code, with a missing or wrong code (`console-accounts.test.ts`) | 403 `otp_required` even after step-up; missing code 400, wrong code counted; nothing changes. The right code makes the change, and the account and every active superadmin get `console_account_changed` |
| Disable or remove a console account; change its password (`console-accounts.test.ts`, `owner-auth.test.ts`) | its sessions rejected on the next request (other sessions after a change); audited; password-changed email sent |
| Cross-site form post to a server action | rejected |
| Upload a renamed `.html` as `.png` | rejected |
| Scan counter with WhatsApp preview fetch and `Sec-Purpose: prefetch` | not counted |
| Kill the Next.js process | systemd restarts it, uptime alert fires once |
| Restore last night's backup to a scratch DB | succeeds |
| Delete last night's off-server copy in R2 with the server's token (as built, go-live) | refused by the bucket lock |

Plus a dependency audit (`npm audit`, Next.js advisories) and an external scan (OWASP ZAP baseline) on staging.

---

## 16. Build order (backend phase)

All ten phases are built. Phases 2–9 are covered by the automated suites in `web/tests` (`npm test`: unit, db and
api projects against PostgreSQL 19; `npm run test:e2e`: Playwright against the production build). Phase 1 and the
local part of phase 10 are checked in a disposable Ubuntu 24.04 container (`deploy/test/run.ps1`, results in
`deploy/test/RESULTS.md`). What needs the real domain (SSL Labs, real Turnstile and Resend keys, external ZAP scan)
is the "Before go-live" checklist in `deploy/RUNBOOK.md`.

| Phase | Work | Check |
|---|---|---|
| 1 | VPS hardening, PostgreSQL, Nginx, TLS, systemd, backups | SSL Labs A+, backup restore works |
| 2 | Schema, migrations, RLS, binding trigger, audit log | SQL tests for trigger and RLS pass |
| 3 | Better Auth: owner (password + TOTP/passkey; since 31 Dec 2026 password, passkey optional), users email + password (`disableSignUp`, Argon2id, Have I Been Pwned, reset links, session revocation), sessions | sign-in, lockout, reset and enumeration tests from section 15 |
| 4 | Rate limiter + Turnstile helpers | limit tests from section 15 |
| 5 | Batches with card codes (HMAC), one-time encrypted print file, sell screen | file downloads once; codes never shown again |
| 6 | Scan routes `/q` `/t`, state screens, counting | state table in section 4 step 1, tracking filters |
| 7 | Card code (step 2), sign-up (step 3), owner approval with approval code (step 4), first sign-in (step 5), card limits, release, replace card | full flow + race test + card-limit and code tests from section 15 |
| 8 | Profiles API (draft and published, section 11.1), publish with cache revalidation, uploads, AI builder (SSRF-safe) | IDOR tests; draft never visible on `/p`; publish shows on another device within 5 s |
| 9 | Analytics rollups, `/go` links, Gaadi Hatao relay | counts match a scripted test |
| 10 | Security test list, ZAP scan, go-live checklist | all pass |

---

## 17. What was built

The demo modules are gone: no accounts, card codes, approval codes, drafts or sessions live in the browser any more,
and the production build contains no demo logins, demo password, demo TOTP or on-screen codes (checked by the
`no-demo` Playwright spec). Screens kept their design and copy; they now call the server.

- **Server** (`web/src/server/**`, shared by Next.js and the worker): lazy config with production refusals, JSON
  logger that redacts codes, tokens and passwords and masks emails, HMAC/HKDF/AES-GCM helpers, Drizzle with
  `withUser`/`withOwner`/`withSystem`/`withPublic` transactions (RLS), the section 9 limits in `src/server/limits.ts`
  (PostgreSQL store), server-side Turnstile, Better Auth with the `cardAuth` plugin, session guard and owner step-up,
  card states with row locks, the batch job and one-time print file, scan counting, profiles with draft/published,
  uploads, SSRF-safe AI pre-fill, analytics roll-ups, Gaadi Hatao alert limits and alert emails.
- **Database** (`web/drizzle/`): the section 11 tables, the section 5 binding trigger, immutable public ids, an
  insert-only audit log, RLS on user data, `SECURITY DEFINER` functions for public reads, two roles (`dtt_migrator`,
  `dtt_app`).
- **Worker** (`npm run worker`): encrypted email jobs through Resend, batch generation, hourly clean-ups,
  nightly analytics roll-up, salt rotation, 90-day event purge, media clean-up.
- **Card flow**: `/q/{id}` and `/t/{id}` → `/setup/{id}` (server-rendered state) → card code with Turnstile → sign-up
  → "Waiting for approval" → owner approves with step-up → approval code by email → `/login`: email + password, then
  the code → page type → editor → Publish → every scan opens `/p/{slug}`. Locks, On hold and sign-up counts are
  stored on the card row and re-checked on every request; the UI only shows them.
- **Owner console** (`/ar-hq`, 404 without an owner session): email + password or passkey sign-in (TOTP until 31 Dec 2026); superadmins and up to 2 admins (Accounts page); Sell (removed in FEAT-0); sign-ups
  (approve, resend, cancel approval, reject, hold, suspend, reactivate; "Email bounced" flag); batches (one-time ZIP print file, export without
  codes); cards split into Active and Not active (deactivate, activate, replace card, preview); businesses; a Security page (passkeys, sign out everywhere). Approve, resend,
  cancel approval, export, replace and adding a passkey ask for the password again (step-up).
- **Pages**: `/p/{slug}` is rendered on the server from `profiles.published` only, cached in memory with a tag that
  Publish, suspend and replace expire at once; drafts never reach it. Uploads go to `/api/me/media`.
- **Headers**: nonce CSP with `'strict-dynamic'` from `src/proxy.ts` on every page (`style-src 'unsafe-inline'` stays
  for the templates' style attributes), the other headers from `next.config.ts`.
- **Owner creation**: `npm run owner:create` (on the server: `sudo designtotap-owner-create`) asks for the password
  and creates a superadmin (`Superadmin created: <email>`); it refuses when 2 superadmins exist. No authenticator.
- **Deployment**: `deploy/` (setup script, Nginx, systemd units and timers, backup, restore test, uptime check,
  release and rollback) and `deploy/RUNBOOK.md`.

---

## 18. Open questions for the client

1. Can the printer put the card code under a scratch-off panel (or in a sealed sleeve)? The flow depends on the code
   staying hidden until the card is bought.
2. Who marks cards Sold at the counter: the owner only, or shop staff accounts? Should cards be settable up without
   being marked Sold first (simpler, but a scratched shelf card could then be claimed)?
3. Limits: 3 sign-ups per card, 5 wrong codes then a 30-minute lock, 10 then On hold. Change any of them?
4. Owner-created logins were removed (every account starts from a card). Does the client still need them?
5. NFC: standard NTAG213/215 (locked) or NTAG 424 DNA (anti-clone, higher cost)?
6. Should the console be limited to the shop's IP address?
7. ~~SMS or WhatsApp provider for Gaadi Hatao relays~~ Decided 24 Dec 2026: alerts go by email through Resend,
   and the page shows the owner's number with *Call driver* (section 0).

Open points from the backend build (current behaviour kept until decided):

8. **Cloudflare Workers demo**: `wrangler.jsonc` and `web/wrangler.jsonc` are kept, and a push to `main` still
   triggers Workers Builds. The Worker cannot run the backend (no PostgreSQL, native modules); see
   `deploy/test/RESULTS.md`. Decide whether to switch it off once the VPS is live.
9. **Gaadi Hatao owner details**: alerts are emailed and the page shows the owner's name and number (question 7).
   Open: whether the car owner can hide the number or other details on the page. Today every filled-in detail is
   shown and there is no hide switch.
10. ~~Owner backup codes~~ Gone with the authenticator (31 Dec 2026): console sign-in is email + password. A forgotten
    password is reset by email; without the email, a new superadmin is created from the server command line while
    fewer than 2 exist.
11. Limits (question 3) live in `web/src/server/limits.ts`; the console IP allowlist (question 6) is a commented block
    in `deploy/nginx/designtotap.conf`; superadmins add up to 2 admins on the Accounts page (31 Dec 2026).

---

## Sources

- OWASP [Email Validation and Verification](https://cheatsheetseries.owasp.org/cheatsheets/Email_Validation_and_Verification_Cheat_Sheet.html)
  (single-use, time-limited verification; no activation before verification; pre-account hijacking; consistent
  responses).
- OWASP [Authentication](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html),
  [Multifactor Authentication](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html) and
  [Password Storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) cheat sheets (Argon2id minimum parameters).
- Next.js [serverActions config](https://nextjs.org/docs/app/api-reference/config/next-config-js/serverActions) (Origin check) and the
  [`Origin: null` advisory](https://github.com/vercel/next.js/security/advisories/GHSA-mq59-m269-xvcx);
  [proxy.ts is not authorization](https://www.permit.io/blog/nextjs-16-proxy-authorization);
  2026 security releases ([May](https://vercel.com/changelog/next-js-may-2026-security-release)).
- Better Auth [email and password](https://better-auth.com/docs/authentication/email-password) (`requestPasswordReset`, `revokeSessionsOnPasswordReset`, `disableSignUp`) and
  [rate limits](https://better-auth.com/docs/concepts/rate-limit).
- [rate-limiter-flexible](https://github.com/animir/node-rate-limiter-flexible) (PostgreSQL store).
- Cloudflare Turnstile [works on any site](https://developers.cloudflare.com/turnstile/get-started/) and
  [must be verified server-side](https://developers.cloudflare.com/turnstile/get-started/server-side-validation).
- NXP [NTAG 424 DNA](https://www.nxp.com/products/rfid-nfc/nfc-hf/ntag-for-tags-and-labels/ntag-424-dna-424-dna-tagtamper-advanced-security-and-privacy-for-trusted-iot-applications:NTAG424DNA)
  and [SUN application note](https://www.nxp.com/docs/en/application-note/AN12196.pdf).
- Quishing and sticker overlays: [Security Boulevard](https://securityboulevard.com/2026/06/qr-jacking-2-0-defending-against-redirection-hijacking/),
  [Hoxhunt](https://hoxhunt.com/blog/quishing).
- Scan counting and automated traffic: [Delivr](https://delivr.com/faq/1628/how-automated-traffic-affects-qr-code-analytics);
  MDN [Sec-Purpose](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Sec-Purpose).
- PostgreSQL RLS for Node apps: [field notes](https://dev.to/ahmed_mahmoud360/postgres-row-level-security-for-multi-tenant-nodejs-apps-roles-pooled-connections-and-blind-1192).
- QR print rules: [error correction and logos](https://dev.to/tinali7564eng/qr-code-error-correction-levels-l-m-q-h-capacity-damage-tolerance-and-logo-embedding-guide-50jo),
  [printing guidelines](https://qrcode.co.uk/blog/qr-code-printing-guidelines/).
