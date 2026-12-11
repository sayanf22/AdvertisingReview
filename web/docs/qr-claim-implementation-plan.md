# AdvertisingReview – QR claim, approval and permanent binding

**Implementation plan · backend not built yet · written 11 December 2026**

This is the plan for the one feature the client cares about most: the owner prints QR codes in bulk, sells them in
the shop, the buyer scans one to sign up, the owner approves the account, and from then on that QR is tied to that
account forever and always opens its page.

Security is the first requirement. People passing the shop will try to claim QRs that are not theirs, guess codes and
spam sign-ins. Every step below says what can go wrong and what stops it.

Related: [security-and-backend-flow.md](security-and-backend-flow.md) (general platform security, analytics, API list).
Where the two documents differ, **this one wins** for anything about QR codes, claiming and approval.

---

## 1. Decisions at a glance

| Topic | Decision |
|---|---|
| Stack | Next.js 16 (App Router, Node runtime) + PostgreSQL on the client's Hostinger VPS, behind Nginx. Drizzle ORM. Better Auth for sessions, email codes and owner 2FA. `rate-limiter-flexible` on PostgreSQL. Cloudflare Turnstile on public forms. |
| QR ID | 12 random characters (Crockford Base32, about 60 bits). Printed as `AR-7K3M-9P2Q-XH4T`. Cannot be guessed. |
| Setup code | 10 random characters (about 50 bits), printed **under a scratch-off panel** on the back of the card. Stored only as a keyed hash. Used once. |
| Who can claim | Only a QR that shop staff have marked **Sold**. Unsold stock on the shelf cannot be claimed at all. |
| Sign-up | Only through a sold QR + its setup code + an email code. There is no open sign-up on the website. |
| Approval | Every new account waits for the owner. The QR is reserved for that claim while it waits. |
| Binding | Once approved, the QR is bound to the account permanently. A database trigger blocks any change. The only exception is an owner-only "replace damaged card", which retires the old QR for good. |
| Scans and taps | Counted on the server, at separate URLs for QR (`/q/…`) and NFC (`/t/…`), with bot and prefetch filtering. Accurate enough to ship (section 10). |
| Visual uniqueness | Every QR encodes a different ID, so every pattern is different. Batches can also use a design style (dots, rounded eyes, colour). |

---

## 2. How it works, in plain words

1. **Owner generates a batch** in the owner console, for example 500 codes. Each code gets a random ID and a random
   setup code. The owner downloads the print file **once**. Setup codes are never shown again.
2. **The printer prints cards**: QR + short ID + `advertisingreview.in` on the front, setup code under a scratch-off
   panel on the back. The client writes the NFC tag with the NFC link and **locks** it.
3. **Cards go on the shelf** as *In stock*. Scanning one shows "This QR is not activated yet. Buy it at the shop."
   Nothing else can be done with it.
4. **At the sale**, staff scan the card in the console's *Sell* screen. It becomes *Sold* and can be claimed for
   30 days.
5. **The buyer scans the QR**, scratches the panel, types the setup code, enters their email and the 6-digit code
   emailed to them, then fills in their name, business and phone.
6. **The claim waits for the owner**. The QR is reserved for this claim, so nobody else can try it.
7. **Owner approves.** The account becomes active and the QR is bound to it permanently.
8. **First sign-in**: the user picks QR Menu, Personal, Business or Gaadi Hatao, picks a template and builds the page.
9. **From then on**, every scan of that QR and every tap of that NFC card opens that page.

```mermaid
stateDiagram-v2
  [*] --> generated: owner creates batch
  generated --> in_stock: print file downloaded
  in_stock --> sold: staff sells it
  sold --> in_stock: claim window expires (30 days)
  sold --> claim_pending: setup code + email verified
  claim_pending --> sold: owner rejects and releases
  claim_pending --> held: owner rejects as fraud
  claim_pending --> active: owner approves
  active --> suspended: owner suspends account
  suspended --> active: owner reactivates
  active --> retired: owner replaces a damaged card
  held --> sold: owner clears after checking
  retired --> [*]
```

`retired` is final. A retired QR is never bound to anyone again.

---

## 3. QR and NFC design

### 3.1 Identifiers

| Value | Format | Entropy | Stored as | Where it appears |
|---|---|---|---|---|
| `public_id` | 12 chars, Crockford Base32 (no I, L, O, U) | ~60 bits | plain, unique index | QR URL, NFC URL, printed `AR-XXXX-XXXX-XXXX` |
| `setup_code` | 10 chars Crockford Base32, shown `XXXXX-XXXXX` | ~50 bits | `HMAC-SHA256(SETUP_PEPPER, code)` | scratch-off only |
| `claim_id` | UUIDv7 | – | plain | server only |

- Generated with `crypto.randomInt` / `crypto.getRandomValues` (CSPRNG). Never sequential, never derived from time.
- Why not shorter: with 100,000 codes issued, a random 12-character guess finds one roughly once in 10¹³ tries. With
  the per-IP limits below, guessing is useless.
- Why HMAC for the setup code and not Argon2id: the code is already high-entropy random data, so a keyed fast hash is
  enough and avoids slow hashing on every attempt. The pepper lives in an environment variable, not the database, so a
  database leak alone does not reveal codes. Comparison is constant-time (`crypto.timingSafeEqual`).
- Input is normalised before checking: uppercase, strip spaces and dashes, map `I/L→1`, `O→0` (Crockford rules).

### 3.2 URLs

| Medium | URL | Counted as |
|---|---|---|
| QR | `https://advertisingreview.in/q/{public_id}` | QR scan |
| NFC | `https://advertisingreview.in/t/{public_id}` | NFC tap |
| Sharing | `https://advertisingreview.in/p/{slug}` | Page view (shared link) |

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

- Front: QR, `AR-XXXX-XXXX-XXXX`, the domain text `advertisingreview.in` (people can check where it goes).
- Back: setup code under a **scratch-off** panel (or inside a sealed sleeve) and the line
  "Do not buy if the panel is scratched."
- Tamper-evident lamination if the card is shown on a counter.

### 3.5 NFC tags

- The client writes `https://advertisingreview.in/t/{public_id}` and then **permanently locks** the tag
  (NTAG213/215/216 static lock bits), so nobody can rewrite it to a scam link.
- Optional upgrade for anti-cloning: **NTAG 424 DNA** with SUN messages. Each tap adds a fresh AES-signed counter to the
  URL, which the server verifies, so copied tags and replayed links are rejected. Costs more per tag; the plan keeps
  the server ready for it (`/t/{id}?picc_data=…&cmac=…`).

---

## 4. The claim flow, step by step

Every step is a server action or route handler that checks everything again. The browser is never trusted.

### Step 1 · Scan (`GET /q/{id}`)

| QR state | What the visitor sees |
|---|---|
| unknown ID | Generic "This code isn't valid." (same response and timing as other errors) |
| `generated`, `in_stock` | "Not activated yet. Buy it at the shop." No form. |
| `sold` | "Set up your page" → step 2 |
| `claim_pending` | "This QR is being set up." No form. |
| `held` | "This QR is on hold. Contact the shop." |
| `active` + page published | 302 to the page |
| `active` + not published | "Coming soon" with the business name |
| `suspended`, `retired` | "This QR is no longer active." |

### Step 2 · Setup code (`POST /api/claim/code`)

- Requires a valid Turnstile token (checked with Siteverify on the server).
- Server, in one transaction: lock the QR row (`SELECT … FOR UPDATE`), check state is `sold` and the sale is under
  30 days old, check attempt counters, compare the HMAC.
- Wrong code: count the failure (per QR, per IP, globally). Responses never say how close the guess was.
- Right code: create a **claim ticket**: random 32-byte token, stored hashed, valid 30 minutes, bound to this QR, set
  as an `HttpOnly; Secure; SameSite=Strict` cookie. The setup code is **not** consumed yet, in case the buyer's email
  step fails. It is consumed when the claim is submitted.

### Step 3 · Email (`POST /api/claim/email` → `POST /api/claim/email/verify`)

- Needs the claim ticket. Sends a 6-digit code (Better Auth email OTP: `storeOTP: "hashed"`, `expiresIn: 600`,
  `allowedAttempts: 5`, `resendStrategy: "rotate"`).
- The screen always says "We sent a code if the address can receive mail". Nothing reveals whether the email already
  has an account.
- After the code is verified:
  - **email already approved** (for example the owner created this login): bind directly. The claim goes to the owner
    queue only if the owner turned on "approve every QR link".
  - **email belongs to a suspended or rejected account**: stop. Show "Contact the shop."
  - **new email**: step 4.

### Step 4 · Details and submit (`POST /api/claim/submit`)

- Needs the claim ticket and the verified email. Fields: name, business name, phone (all validated with zod, length
  limits, phone in E.164).
- One transaction:
  1. lock the QR row, check it is still `sold`;
  2. create the user with `status = pending`;
  3. create `claims` row (`status = pending`);
  4. set QR `claim_pending`, `claim_id`;
  5. **consume the setup code** (`setup_code_used_at = now()`);
  6. write audit log;
  7. queue an email to the owner ("1 new claim").
- If two people race with the same code, the row lock and the state check let exactly one win.

### Step 5 · Owner approval (owner console)

- The owner sees: QR ID, batch, sale date and staff member, email, name, business, phone, IP country, device, number
  of failed attempts on this QR, time between sale and claim.
- **Approve** needs a fresh owner session (step-up: authenticator code within the last 10 minutes). One transaction:
  user `approved`, claim `approved`, QR `active`, `qr_codes.account_id = user.id` (permanent), audit log, welcome email.
- **Reject and release**: claim `rejected`, QR back to `sold`. The setup code is **re-issued**: the owner prints a new
  sticker for the buyer, because the old code was used.
- **Reject as fraud**: QR `held`, user `rejected`, IP noted. Only the owner can clear it.

### Step 6 · First sign-in

- The user signs in with email + code, chooses the page type (`menu | personal | business | vehicle`), then a template,
  then builds the page. Publishing makes the QR open the page.

```mermaid
sequenceDiagram
  participant B as Buyer
  participant S as Server
  participant O as Owner
  B->>S: GET /q/{id}
  S-->>B: state = sold → setup page
  B->>S: setup code + Turnstile
  S-->>B: claim ticket cookie (30 min)
  B->>S: email
  S-->>B: 6-digit code by email
  B->>S: code
  B->>S: name, business, phone
  S->>S: lock QR row, create pending user + claim, consume setup code
  S-->>O: "new claim" email
  O->>S: approve (with fresh 2FA)
  S->>S: user approved, QR active, binding written (permanent)
  S-->>B: welcome email
  B->>S: sign in → choose type → build page → publish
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

- **Damaged or lost card**: the owner runs *Replace card* (step-up 2FA, reason required). The old QR becomes `retired`
  (scanning shows "no longer active"), a new in-stock QR is bound to the same account, and both actions go to the audit
  log. The account keeps its page and analytics. This is the only way the QR for an account can change, and the old one
  can never point anywhere else.
- **Reliability** (works every scan):
  - `/q` and `/t` are small route handlers with one indexed lookup, an in-process cache (60 s, cleared on publish,
    suspend and replace card), and no page rendering.
  - Nginx serves them before anything else; the Next.js process runs under `systemd` with auto-restart.
  - Uptime check every minute on a known QR; alert the owner by email if it fails twice.
  - Daily encrypted database backups, kept off the server; restore tested monthly.
  - The domain must be renewed automatically (a lapsed domain breaks every printed QR). Calendar reminder 60 days before.

---

## 6. Accounts, sign-in and sessions

| Item | Users (shopkeepers) | Owner |
|---|---|---|
| Sign-up | Only via a sold QR claim (section 4), or created by the owner | Created once from the server command line |
| Sign-in | Email + 6-digit code (no password) | Email + password + authenticator code (TOTP) or passkey |
| Password storage | – | Argon2id, m = 19 MiB, t = 2, p = 1 (OWASP minimum) |
| Session cookie | `__Secure-` prefixed, `HttpOnly`, `Secure`, `SameSite=Lax` | same, `SameSite=Strict` |
| Session length | 7 days absolute, 24 h idle | 2 h absolute, 30 min idle |
| Sensitive actions | – | Step-up: fresh authenticator code within 10 min (approve, export, replace card, change roles) |
| Revocation | All sessions revoked on suspend or email change | Sign out everywhere button |

- Better Auth email OTP with `disableSignUp: true` for normal sign-in, so the sign-in form can never create accounts.
  Accounts are created only inside the claim transaction.
- The sign-in screen gives **the same answer** for every email ("check your email"). The account state (pending,
  suspended, no account) is shown only after the code is verified, so the form cannot be used to find out who has an
  account.
- Sessions live in PostgreSQL and are checked on every server action, route handler and data read. `proxy.ts` only does
  fast redirects; it is **not** the security check (Next.js advisories in 2025–2026 showed proxy/middleware checks can be
  bypassed).
- Every query for user data filters by the session's user id **and** PostgreSQL Row-Level Security enforces it, with the
  app connecting as a non-owner role that sets `app.user_id` per transaction.

### Roles

| Role | Can | Cannot |
|---|---|---|
| `owner` | everything | – |
| `staff` (shop counter, optional) | see stock, mark QRs Sold, see their own sales | see setup codes, approve, export, see user data |
| `user` | edit their own page, see their own analytics and QR | anything else |

---

## 7. Owner console

- Lives at a non-public path (`OWNER_BASE`, now `/ar-hq`), answers 404 without an owner session, `noindex`, not in
  `robots.txt`. The path is not a secret we rely on; all checks are server-side.
- Optional and recommended: Nginx `allow`/`deny` so the console only answers from the shop's and owner's IP addresses.
- Login: Turnstile, then password, then TOTP/passkey. 5 failures per 15 min per IP; 10 per hour per account locks the
  account for 1 hour and emails the owner.
- Every login, approval, rejection, export, sale, replacement and role change is written to an **append-only audit
  log** (insert-only table, no update or delete grants).
- New-device login sends the owner an email with time, IP and device.

### Batch generation and the print file

- A batch is up to 5,000 codes, created by a background job (pg-boss on PostgreSQL) in one transaction.
- The **print file** (PDF for the printer + CSV for the print shop) is the only place plaintext setup codes ever exist:
  - built in memory and encrypted with AES-256-GCM at rest while waiting;
  - downloadable **once**, within 24 hours, after step-up 2FA; then deleted;
  - the console never shows setup codes on screen.
- Lost print file before printing: *Re-issue setup codes* for in-stock codes of that batch (new codes, old ones invalid).

---

## 8. Threat model

| # | Who / what | Attack | Controls |
|---|---|---|---|
| 1 | Passer-by in the shop | Scans a QR on the shelf and tries to claim it | Unsold codes cannot be claimed at all (`in_stock`). Setup code is under a scratch-off panel. Every claim still needs owner approval. |
| 2 | Passer-by | Photographs a card, waits until it is sold, then claims it first | Needs the setup code under the scratch-off, which they never saw. Claim window starts at sale; the owner sees claims made minutes after a sale from an unusual device. |
| 3 | Attacker online | Guesses setup codes | 50-bit code, 5 tries per QR per 30 min, QR goes `held` after 10, per-IP and global limits, Turnstile. |
| 4 | Attacker online | Guesses QR IDs to find valid ones | 60-bit IDs, identical "not valid" response, unknown-ID lookups limited per IP, then Turnstile. |
| 5 | Two buyers | Race to claim the same QR | Row lock + state check in one transaction; setup code consumed on submit. |
| 6 | Bot | Mass sign-ups | No open sign-up. Claims need a sold QR + code + email code + Turnstile + approval. |
| 7 | Attacker | Email bombing (sends codes to someone's inbox) | 3 codes per email per 15 min, 10 per day; per-IP limits; Turnstile. |
| 8 | Attacker | Guesses the 6-digit email code | 5 tries per code, 10 min expiry, codes stored hashed, per-email and per-IP limits. |
| 9 | Attacker | Finds out which emails have accounts | Same response for every email until the code is verified. |
| 10 | Attacker | Steals a session | `HttpOnly` cookies, nonce-based CSP, no user HTML, short owner sessions, revoke on suspend. |
| 11 | Attacker site | CSRF on actions | Server Actions' built-in Origin check (keep Next.js patched: an `Origin: null` bypass was fixed in 2026), SameSite cookies, Origin check on route handlers too. |
| 12 | Logged-in user | Edits someone else's page or reads their analytics (IDOR) | Ownership check in every handler + PostgreSQL RLS. IDs are never taken from the client for ownership. |
| 13 | Attacker | Finds and attacks the owner console | 404 without session, optional IP allowlist, Turnstile, password + TOTP/passkey, lockout, login alerts. |
| 14 | Insider (staff) | Claims or resells codes | Staff cannot see setup codes or approve. Sales are logged per staff member. |
| 15 | Leaked database | Setup codes, OTPs | Setup codes are HMAC'd with a pepper outside the DB; OTPs hashed; owner password Argon2id; backups encrypted. |
| 16 | Scammer | Sticks a fake QR over a real one (quishing) | Domain printed on the card; pages only on `advertisingreview.in`; no login is ever asked on a scanned page except the claim; tamper-evident lamination; tell buyers to check the domain. Consider registering obvious look-alike domains. |
| 17 | Scammer | Rewrites an NFC tag to a scam link | Tags permanently locked after writing; optional NTAG 424 DNA. |
| 18 | Attacker | Clones an NFC tag | A clone points to the same real page (harmless). With NTAG 424 DNA, clones fail verification. |
| 19 | Attacker | Inflates scan or click counts | Server-side counting with bot/prefetch filtering, per-IP caps, unique-visitor counts (section 10). |
| 20 | Attacker | Floods the server (DoS) | Nginx `limit_req`/`limit_conn`, cached public pages, small redirect handlers; optional free Cloudflare proxy in front of the VPS. |
| 21 | Attacker | Uploads a malicious image | Type sniffing, 2 MB cap, re-encode with `sharp` (strips metadata), random names, served with `nosniff`. |
| 22 | Attacker | SSRF through the AI builder | Fetch on the server only, HTTPS only, block private IP ranges after DNS resolution, size and time limits. |
| 23 | Harasser | Spams a car owner via Gaadi Hatao | 3 alerts per QR per IP per 10 min, 30 per QR per day, Turnstile after the first; owner's number never sent to the browser. |
| 24 | Attacker | Open redirect via `/q` | Redirect target built only from the database (`/p/{slug}`). |
| 25 | Owner mistake | Approves a fraud claim | Claim review shows risk signals; *Replace card* can recover; audit log. |

---

## 9. Rate limits

Two layers: **Nginx** (`limit_req`, coarse, per IP) and **app** (`rate-limiter-flexible` with the PostgreSQL store,
per key). Every limit answers `429` with `Retry-After` and a plain message. Numbers are starting values and live in one
config file.

| Endpoint | Key | Limit | When exceeded |
|---|---|---|---|
| `GET /q/:id`, `/t/:id` | IP | 120 / min (Nginx) | 429 |
| unknown QR IDs | IP | 20 / 10 min | Turnstile page, then 429 |
| `POST /api/claim/code` | QR | 5 wrong / 30 min | QR locked 30 min |
| | QR | 10 wrong total | QR `held`, owner emailed |
| | IP | 10 / hour, 30 / day | 429 |
| | global | 200 wrong / hour | Turnstile forced for everyone, owner alerted |
| send email code | email | 3 / 15 min, 10 / day | 429 |
| | IP | 10 / hour | 429 |
| verify email code | code | 5 tries | code dead, request a new one |
| | IP | 20 / hour | 429 |
| owner login | IP | 5 / 15 min | 429 |
| | account | 10 / hour | locked 1 hour, owner emailed |
| profile save | user | 60 / min | 429 |
| image upload | user | 20 / hour, 50 MB total | 429 |
| AI builder | user | 10 / day | message |
| Gaadi Hatao alert | QR + IP | 3 / 10 min | 429 |
| | QR | 30 / day | owner told alerts are paused |
| `POST /api/events` | IP | 300 / hour | dropped |

Behind Nginx, the client IP comes from `X-Real-IP` set by Nginx only; the app ignores any `X-Forwarded-For` it did not
set.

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
- **Button clicks**: `https` links (website, Instagram, WhatsApp `wa.me`, Maps) go through `/go/{linkId}`, a server
  redirect counted the same way. `tel:` and `mailto:` links cannot be redirected reliably, so they are counted with a
  first-party beacon and labelled "approximate" in the dashboard.

**Decision: ship QR scans, NFC taps, unique visitors and https button clicks. Label phone and email clicks as
approximate.**

---

## 11. Data model (core tables)

```text
users            id uuid pk, email citext unique, name, phone, role (owner|staff|user),
                 status (pending|approved|suspended|rejected), kind (menu|personal|business|vehicle|null),
                 created_at, approved_at, approved_by
batches          id, name, size, design jsonb, created_by, created_at, print_file_downloaded_at
qr_codes         id uuid pk, public_id char(12) unique, batch_id fk,
                 setup_code_hmac bytea, setup_code_used_at, setup_code_version int,
                 status (generated|in_stock|sold|claim_pending|active|held|suspended|retired),
                 sold_at, sold_by fk users, claim_id fk, account_id fk users (set once),
                 failed_attempts int, locked_until, created_at
claims           id uuid pk, qr_id fk, email, name, business, phone, status (pending|approved|rejected),
                 ip_hash, user_agent, created_at, decided_at, decided_by, decision_note
profiles         id uuid pk, user_id fk unique, qr_id fk unique, slug unique, kind,
                 draft jsonb (validated), draft_updated_at,
                 published jsonb (validated, null until first publish), published_at, published_version int
claim_tickets    token_hash pk, qr_id, expires_at, email_verified_at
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

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/q/:id`, `/t/:id` | anyone | state screen or 302 to the page; counts scans |
| POST | `/api/claim/code` | anyone with Turnstile | setup code → claim ticket |
| POST | `/api/claim/email`, `/api/claim/email/verify` | claim ticket | email code |
| POST | `/api/claim/submit` | claim ticket + verified email | creates pending user and claim |
| POST | `/api/auth/*` | Better Auth | sign-in codes, sessions, owner 2FA |
| GET/PUT | `/api/me/profile` | user | own **draft** only; GET also returns `published_at`, `has_unpublished_changes` |
| POST | `/api/me/publish` | approved user | copies draft → published, revalidates `/p/{slug}` and the `/q` cache (section 11.1) |
| GET | `/api/me/analytics?days=` | user | own stats only |
| GET | `/go/:linkId` | anyone | counted redirect for https links |
| POST | `/api/events` | anyone | beacon for approximate clicks and Gaadi Hatao alerts |
| POST | `/api/alerts/:qrId` | anyone with Turnstile | Gaadi Hatao relay |
| * | `/api/owner/*` | owner (step-up for sensitive) | batches, print file, sell, claims, users, replace card, audit |
| POST | `/api/staff/sell` | staff or owner | marks a QR Sold |

---

## 13. Stack and server setup

- **App**: Next.js 16 on Node 22 LTS, `next start` under `systemd`, non-root user, `NODE_ENV=production`. Pin and update
  Next.js on every security release (2026 had several proxy-bypass, SSRF and DoS fixes).
- **Database**: PostgreSQL 16+, listening on localhost only. App role without DDL rights; migrations run by a separate
  role. Daily `pg_dump` encrypted with age/GPG, copied off the server.
- **Libraries**: Drizzle ORM, Better Auth (email OTP, two-factor, passkey, admin), `rate-limiter-flexible`, zod, sharp,
  pg-boss, Nodemailer (client's SMTP), `qrcode` for rendering.
- **Edge**: Nginx with TLS (Let's Encrypt, auto-renew), HTTP/2, `limit_req` zones, real-IP handling, gzip/brotli. Optional
  free Cloudflare proxy for DDoS absorption.
- **Headers**: HSTS, nonce-based CSP, `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`,
  `Permissions-Policy` (baseline already in `next.config.ts`).
- **VPS**: UFW (22 with keys only, 80, 443), `fail2ban` for SSH, unattended security upgrades, SSH password login off,
  root login off.
- **Secrets** in `/etc/advertisingreview/env` (mode 600): `DATABASE_URL`, `BETTER_AUTH_SECRET`, `SETUP_PEPPER`,
  `PRINT_FILE_KEY`, `TURNSTILE_SECRET`, `SMTP_*`, `DEEPSEEK_API_KEY`. Never in git, never logged.

---

## 14. Monitoring and response

- Alerts to the owner's email: new claims, a QR going `held`, the global failure circuit tripping, owner login from a new
  device, uptime check failing, backup failing.
- Logs: structured JSON, no OTPs, no setup codes, no full emails in logs (hash or mask).
- Incident playbook: suspend account → revoke sessions → `held` the QR → check audit log → decide release or
  replacement.

---

## 15. Security testing before go-live

| Test | Pass when |
|---|---|
| Brute-force setup code with a script | locks after 5, `held` after 10, IP blocked |
| Claim an in-stock QR | refused, no form shown |
| Two parallel submits on one QR | exactly one claim exists |
| Change `account_id` of an active QR in SQL | trigger raises an error |
| Reuse a retired QR | refused |
| Read another user's profile/analytics by changing ids | 404, RLS returns no rows |
| Edit the page, open `/p/{slug}` before and after Publish | before: old version; after: new version on another device within 5 s |
| Publish with a media id owned by another user, or from a suspended account | refused, nothing changes |
| Sign-in form with unknown vs known email | identical response and similar timing |
| 4th email code within 15 min | 429 |
| Owner console without session, with user session | 404 both |
| Cross-site form post to a server action | rejected |
| Upload a renamed `.html` as `.png` | rejected |
| Scan counter with WhatsApp preview fetch and `Sec-Purpose: prefetch` | not counted |
| Kill the Next.js process | systemd restarts it, uptime alert fires once |
| Restore last night's backup to a scratch DB | succeeds |

Plus a dependency audit (`npm audit`, Next.js advisories) and an external scan (OWASP ZAP baseline) on staging.

---

## 16. Build order (backend phase)

| Phase | Work | Check |
|---|---|---|
| 1 | VPS hardening, PostgreSQL, Nginx, TLS, systemd, backups | SSL Labs A+, backup restore works |
| 2 | Schema, migrations, RLS, binding trigger, audit log | SQL tests for trigger and RLS pass |
| 3 | Better Auth: owner (password + TOTP/passkey), user email OTP with `disableSignUp`, sessions | sign-in tests, lockouts |
| 4 | Rate limiter + Turnstile helpers | limit tests from section 15 |
| 5 | Batches, print file (once), sell screen | file downloads once; codes never shown again |
| 6 | Scan routes `/q` `/t`, state screens, counting | state table in 4.1, tracking filters |
| 7 | Claim flow steps 2–4, owner approval, replace card | full flow + race test |
| 8 | Profiles API (draft and published, section 11.1), publish with cache revalidation, uploads, AI builder (SSRF-safe) | IDOR tests; draft never visible on `/p`; publish shows on another device within 5 s |
| 9 | Analytics rollups, `/go` links, Gaadi Hatao relay | counts match a scripted test |
| 10 | Security test list, ZAP scan, go-live checklist | all pass |

---

## 17. Frontend changes made now (demo only, no backend)

- Login no longer reveals account state before the email code is verified, and the website has no open sign-up:
  unknown emails are told to scan their QR.
- QR IDs are 12 characters (`AR-XXXX-XXXX-XXXX`), setup codes are 10 characters (`XXXXX-XXXXX`) with Crockford input
  cleanup.
- QR states in the owner console: In stock, Sold, Pending, Active, Held, Retired. A *Sell* action. Unsold, pending and
  held QRs show their own scan screens.
- Setup codes are no longer shown in the console. Batches have a one-time print file.
- NFC links (`/t/…`) shown in My QR and the batch export.
- Gaadi Hatao text is Hinglish (Latin script).
- The editor saves a draft; **Publish** copies it to the live page. The dashboard and editor show "Not published yet"
  or "Live", and *View live page* opens the published version (section 11.1; demo stores it in the browser).

---

## 18. Open questions for the client

1. Is a scratch-off panel (or sealed sleeve) possible on the printed cards? The plan depends on the setup code staying
   hidden until purchase.
2. Who marks cards Sold at the counter: the owner only, or shop staff accounts?
3. Claim window after a sale: 30 days is the default. Change it?
4. When the owner creates a login in advance, should linking a QR to it still need a second approval?
5. NFC: standard NTAG213/215 (locked) or NTAG 424 DNA (anti-clone, higher cost)?
6. Should the console be limited to the shop's IP address?
7. SMS or WhatsApp provider for Gaadi Hatao relays (needs an account and has running costs).

---

## Sources

- OWASP [Authentication](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html),
  [Multifactor Authentication](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html) and
  [Password Storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) cheat sheets (Argon2id minimum parameters).
- Next.js [serverActions config](https://nextjs.org/docs/app/api-reference/config/next-config-js/serverActions) (Origin check) and the
  [`Origin: null` advisory](https://github.com/vercel/next.js/security/advisories/GHSA-mq59-m269-xvcx);
  [proxy.ts is not authorization](https://www.permit.io/blog/nextjs-16-proxy-authorization);
  2026 security releases ([May](https://vercel.com/changelog/next-js-may-2026-security-release)).
- Better Auth [email OTP plugin](https://better-auth.com/docs/plugins/email-otp) (`allowedAttempts`, `storeOTP`, `disableSignUp`) and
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
