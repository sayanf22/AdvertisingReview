# Designtotap – QR claim, approval and permanent binding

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
| Stack | Next.js 16 (App Router, Node runtime) + PostgreSQL on the client's Hostinger VPS, behind Nginx. Drizzle ORM. Better Auth for email + password sign-in, password reset, sessions and owner 2FA. `rate-limiter-flexible` on PostgreSQL. Cloudflare Turnstile on public forms. |
| Sign-up | **Only from a physical card.** There is no sign-up link or page anywhere on the website. |
| QR ID | 12 random characters (Crockford Base32, about 60 bits). Printed as `AR-7K3M-9P2Q-XH4T`. Cannot be guessed. |
| Card code | 8 random characters (about 40 bits), shown `XXXX-XXXX`, printed on the **back of the card under a scratch-off panel**. Stored only as a keyed hash. It opens the sign-up screen for that one card. |
| Who can sign up | Only on a card that staff marked **Sold**, and only with that card's code. Unsold stock can't be set up even if its panel is scratched. |
| Sign-up screen | Email + password (15–128 characters, NIST SP 800-63B-4, breached-password check, Argon2id) + name, business, phone (optional). The request goes to the owner and the card is reserved. |
| Limits per card | 5 wrong card codes → card locked 30 min; 10 wrong in total → card **On hold**; 3 sign-up requests per card in total, only 1 waiting at a time; plus per-IP, per-email and global limits and Turnstile (section 9). |
| Approval | The owner approves or rejects each sign-up. Approval emails a **6-digit approval code** (7 days, 5 tries, single use, stored as a keyed hash). |
| First sign-in | Email + password, then the 6-digit approval code (needs both the password and the inbox). Then the user picks the business type and builds the page. Later sign-ins: email + password. Forgot password: 1-hour email link. |
| Binding | When the approval code is entered, the card is bound to the account permanently. A database trigger blocks any change. The only exception is an owner-only "replace damaged card", which retires the old card for good. |
| What others see | A bound card opens the business page (302 to `/p/{slug}`), or "Coming soon" with the business name until the page is published. |
| Scans and taps | Counted on the server, at separate URLs for QR (`/q/…`) and NFC (`/t/…`), with bot and prefetch filtering (section 10). |
| Visual uniqueness | Every QR encodes a different ID, so every pattern is different. Batches can also use a design style (dots, rounded eyes, colour). |

---

## 2. How it works, in plain words

1. **Owner generates a batch** in the owner console, for example 500 cards. Each card gets a random ID and a random
   **card code**. The owner downloads the print file **once**; card codes are never shown again.
2. **The printer prints cards**: QR + short ID + `designtotap.in` on the front, the card code under a **scratch-off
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
| QR | `https://designtotap.in/q/{public_id}` | QR scan |
| NFC | `https://designtotap.in/t/{public_id}` | NFC tap |
| Sharing | `https://designtotap.in/p/{slug}` | Page view (shared link) |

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

- Front: QR, `AR-XXXX-XXXX-XXXX`, the domain text `designtotap.in` (people can check where it goes).
- Back: the card code under a **scratch-off** panel (or inside a sealed sleeve), and "Don't buy if the panel is
  scratched". Staff check the panel at the sale.
- Tamper-evident lamination if the card is shown on a counter.

### 3.5 NFC tags

- The client writes `https://designtotap.in/t/{public_id}` and then **permanently locks** the tag
  (NTAG213/215/216 static lock bits), so nobody can rewrite it to a scam link.
- Optional upgrade for anti-cloning: **NTAG 424 DNA** with SUN messages. Each tap adds a fresh AES-signed counter to the
  URL, which the server verifies, so copied tags and replayed links are rejected. Costs more per tag; the plan keeps
  the server ready for it (`/t/{id}?picc_data=…&cmac=…`).

---

## 4. The card flow, step by step

Every step is a server action or route handler that checks everything again, in one transaction with the card row
locked (`SELECT … FOR UPDATE`). The browser is never trusted.

### Step 0 · Sale (`POST /api/staff/sell`)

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

### Step 2 · Card code (`POST /api/claim/code`)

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
  email, name, business, phone, IP country, device, time between sale and sign-up.
- **Approve** needs a fresh owner session (step-up: authenticator code within the last 10 minutes). One transaction:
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

### Step 5 · First sign-in (`POST /api/auth/sign-in/email` → `POST /api/auth/verify-approval`)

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
  O->>S: approve (fresh 2FA)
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
| Sign-up | Only from a sold card: card code → email + password → owner approval → approval code (section 4). No sign-up page, no owner-created logins. | Created once from the server command line |
| Sign-in | Email + password | Email + password + authenticator code (TOTP) or passkey |
| Password rules | 15–128 characters, spaces allowed, no composition rules, no forced expiry, checked against common and breached passwords (Have I Been Pwned, k-anonymity) and against the email, name and business name | 15+ characters, same checks |
| Password storage | Argon2id, m = 19 MiB, t = 2, p = 1 (OWASP minimum), unique salt per hash | same |
| Forgot password | Email link, 1 hour, single use, token stored hashed; all sessions revoked after the reset | Owner recovery codes (shown once at setup) |
| Session cookie | `__Secure-` prefixed, `HttpOnly`, `Secure`, `SameSite=Lax` | same, `SameSite=Strict` |
| Session length | 7 days absolute, 24 h idle | 2 h absolute, 30 min idle |
| Sensitive actions | Change password needs the current password | Step-up: fresh authenticator code within 10 min (approve, resend code, export, replace card, change roles) |
| Revocation | All sessions revoked on password reset, suspend or email change; other sessions on password change | Sign out everywhere button |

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
plugins: [haveIBeenPwned(), twoFactor() /* owner */, passkey() /* owner */],
```

- **Sign-in** answers "Email or password is incorrect." for an unknown email and a wrong password, and always runs one
  password hash so the timing is the same. The account state (waiting for approval, paused, approval code still
  needed) is shown only after the right password. Until the approval code is entered, the password opens only the
  code screen (section 4, step 5).
- **Forgot password** always answers "If there's an account for this email, we sent a link". Only activated, approved
  accounts get a link. The reset page reads the token once, removes it from the address bar, and is served with
  `Referrer-Policy: no-referrer` and `Cache-Control: no-store`. Better Auth checks the new password before it spends
  the token, so a rejected password leaves the link usable.
- **Change password** needs the current password and revokes the other sessions (`revokeOtherSessions: true`).
- Sessions live in PostgreSQL and are checked on every server action, route handler and data read. `proxy.ts` only does
  fast redirects; it is **not** the security check (Next.js advisories in 2025–2026 showed proxy/middleware checks can be
  bypassed).
- Every query for user data filters by the session's user id **and** PostgreSQL Row-Level Security enforces it, with the
  app connecting as a non-owner role that sets `app.user_id` per transaction.
- Use the current patched releases at build time (checked 11 Dec 2026: `next` 16.5.1, `better-auth` 1.7.30,
  `drizzle-orm` 0.45.4, `zod` 4.6.7, `@node-rs/argon2` 2.2.2) and re-check advisories before go-live.

### Roles

| Role | Can | Cannot |
|---|---|---|
| `owner` | everything | – |
| `staff` (shop counter, optional) | see stock, mark cards Sold, see their own sales | see card codes, approve sign-ups, export, see user data |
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

### Batch generation and printing

- A batch is up to 5,000 codes, created by a background job (pg-boss on PostgreSQL) in one transaction.
- The **print file** (PDF for the printer + CSV for the print shop) is the only place plain card codes ever exist:
  - built in memory and encrypted with AES-256-GCM at rest while waiting;
  - downloadable **once**, within 24 hours, after step-up 2FA; then deleted, and only the HMACs stay;
  - the console never shows card codes on screen. The plain *Export list* (IDs and links) has no codes.
- Lost print file before printing: *Re-issue card codes* for the in-stock cards of that batch (new codes, old ones
  stop working).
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
| 5 | Two people | Race to sign up on the same card | Row lock + state check in one transaction; only one sign-up per card can wait. |
| 6 | Bot or passer-by | Sends many sign-up requests | No open sign-up anywhere. Each card needs its code, allows 3 sign-ups in total (then On hold) and 1 waiting at a time; per-IP limits and Turnstile; every sign-up still needs owner approval and the emailed code. |
| 6a | Attacker | Signs up with someone else's email (pre-account hijacking) | The approval code works only after the right password, so the inbox owner can't be tricked into activating it, and the attacker can't activate it without the inbox. Password reset only works on activated accounts. |
| 6b | Card holder | Uses a card code with an email that already has an account | Same "waiting" screen, card stays `sold`, the existing account is untouched and its owner is emailed. |
| 7 | Attacker | Email bombing (approval codes, reset links) | Approval-code resend once a minute and 5 per day per account (and only after the right password); 3 reset links per email per hour; per-IP limits; Turnstile. |
| 8 | Attacker | Guesses or sprays passwords (credential stuffing) | 15-character minimum, breached-password check, Argon2id, 5 failures per 15 min per account and per IP then lock 15 min and email the user, Turnstile after 3 failures, global circuit breaker. |
| 8a | Attacker | Steals or reuses a reset link | Random 32-byte token, stored hashed, 1 hour, single use, `Referrer-Policy: no-referrer`, removed from the address bar, all sessions revoked after reset, user emailed "your password was changed". |
| 9 | Attacker | Finds out which emails have accounts | Same answer and timing for every email on sign-in, card sign-up and forgot password. State is shown only after the right password. |
| 10 | Attacker | Steals a session | `HttpOnly` cookies, nonce-based CSP, no user HTML, short owner sessions, revoke on suspend. |
| 11 | Attacker site | CSRF on actions | Server Actions' built-in Origin check (keep Next.js patched: an `Origin: null` bypass was fixed in 2026), SameSite cookies, Origin check on route handlers too. |
| 12 | Logged-in user | Edits someone else's page or reads their analytics (IDOR) | Ownership check in every handler + PostgreSQL RLS. IDs are never taken from the client for ownership. |
| 13 | Attacker | Finds and attacks the owner console | 404 without session, optional IP allowlist, Turnstile, password + TOTP/passkey, lockout, login alerts. |
| 14 | Insider (staff) | Copies card codes or claims cards | Staff never see card codes (only the one-time print file has them, downloaded by the owner) and cannot approve sign-ups. Sales are logged per staff member. |
| 15 | Leaked database | Card codes, approval codes, passwords | Codes are HMAC'd with a pepper outside the DB; passwords Argon2id; reset tokens hashed; backups encrypted. |
| 16 | Scammer | Sticks a fake QR over a real one (quishing) | Domain printed on the card; pages only on `designtotap.in`; no login is ever asked on a scanned page except the card set-up; tamper-evident lamination; tell buyers to check the domain. Consider registering obvious look-alike domains. |
| 17 | Scammer | Rewrites an NFC tag to a scam link | Tags permanently locked after writing; optional NTAG 424 DNA. |
| 18 | Attacker | Clones an NFC tag | A clone points to the same real page (harmless). With NTAG 424 DNA, clones fail verification. |
| 19 | Attacker | Inflates scan or click counts | Server-side counting with bot/prefetch filtering, per-IP caps, unique-visitor counts (section 10). |
| 20 | Attacker | Floods the server (DoS) | Nginx `limit_req`/`limit_conn`, cached public pages, small redirect handlers; optional free Cloudflare proxy in front of the VPS. |
| 21 | Attacker | Uploads a malicious image | Type sniffing, 2 MB cap, re-encode with `sharp` (strips metadata), random names, served with `nosniff`. |
| 22 | Attacker | SSRF through the AI builder | Fetch on the server only, HTTPS only, block private IP ranges after DNS resolution, size and time limits. |
| 23 | Harasser | Spams a car owner via Gaadi Hatao | 3 alerts per QR per IP per 10 min, 30 per QR per day, Turnstile after the first; owner's number never sent to the browser. |
| 24 | Attacker | Open redirect via `/q` | Redirect target built only from the database (`/p/{slug}`). |
| 25 | Owner mistake | Approves a fraud sign-up | Review shows risk signals (sale time, sign-up count on the card, device, IP country); *Replace card* can recover; audit log. |

---

## 9. Rate limits

Two layers: **Nginx** (`limit_req`, coarse, per IP) and **app** (`rate-limiter-flexible` with the PostgreSQL store,
per key). Every limit answers `429` with `Retry-After` and a plain message. Numbers are starting values and live in one
config file.

| Endpoint | Key | Limit | When exceeded |
|---|---|---|---|
| `GET /q/:id`, `/t/:id` | IP | 120 / min (Nginx) | 429 |
| unknown QR IDs | IP | 20 / 10 min | Turnstile page, then 429 |
| `POST /api/claim/code` | card | 5 wrong in a row | card locked 30 min |
| | card | 10 wrong total | card `held`, owner emailed |
| | IP | 10 / hour, 30 / day | 429 |
| | global | 200 wrong / hour | Turnstile forced for everyone, owner alerted |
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

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/q/:id`, `/t/:id` | anyone | state screen or 302 to the page; counts scans |
| POST | `/api/claim/code` | anyone with Turnstile | card code on a sold card → 30-minute claim ticket cookie |
| POST | `/api/claim/signup` | claim ticket + Turnstile | email, password, name, business, phone → pending sign-up (same answer for every email) |
| POST | `/api/auth/sign-in/email` | Better Auth | email + password; an approved account without its code gets a pending-verification session |
| POST | `/api/auth/verify-approval`, `/api/auth/resend-approval` | pending-verification session | 6-digit approval code → card active, permanent binding, full session |
| POST | `/api/auth/request-password-reset`, `/api/auth/reset-password`, `/api/auth/change-password` | Better Auth | forgot, reset (activated accounts only), change |
| POST | `/api/auth/*` | Better Auth | sessions, owner 2FA |
| GET/PUT | `/api/me/profile` | user | own **draft** only; GET also returns `published_at`, `has_unpublished_changes` |
| POST | `/api/me/publish` | approved user | copies draft → published, revalidates `/p/{slug}` and the `/q` cache (section 11.1) |
| GET | `/api/me/analytics?days=` | user | own stats only |
| GET | `/go/:linkId` | anyone | counted redirect for https links |
| POST | `/api/events` | anyone | beacon for approximate clicks and Gaadi Hatao alerts |
| POST | `/api/alerts/:qrId` | anyone with Turnstile | Gaadi Hatao relay |
| * | `/api/owner/*` | owner (step-up for sensitive) | batches, one-time print file, sign-ups (approve → email approval code, resend, reject, hold), release held cards, users, replace card, audit |
| POST | `/api/staff/sell` | staff or owner | marks a card Sold |

---

## 13. Stack and server setup

- **App**: Next.js 16 on Node 22 LTS, `next start` under `systemd`, non-root user, `NODE_ENV=production`. Pin and update
  Next.js on every security release (2026 had several proxy-bypass, SSRF and DoS fixes).
- **Database**: PostgreSQL 16+, listening on localhost only. App role without DDL rights; migrations run by a separate
  role. Daily `pg_dump` encrypted with age/GPG, copied off the server.
- **Libraries**: Drizzle ORM, Better Auth (email and password, Have I Been Pwned, two-factor, passkey, admin), `@node-rs/argon2`, `rate-limiter-flexible`, zod, sharp,
  pg-boss, Nodemailer (client's SMTP), `qrcode` for rendering.
- **Edge**: Nginx with TLS (Let's Encrypt, auto-renew), HTTP/2, `limit_req` zones, real-IP handling, gzip/brotli. Optional
  free Cloudflare proxy for DDoS absorption.
- **Headers**: HSTS, nonce-based CSP, `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`,
  `Permissions-Policy` (baseline already in `next.config.ts`).
- **VPS**: UFW (22 with keys only, 80, 443), `fail2ban` for SSH, unattended security upgrades, SSH password login off,
  root login off.
- **Secrets** in `/etc/designtotap/env` (mode 600): `DATABASE_URL`, `BETTER_AUTH_SECRET`, `CARD_PEPPER`,
  `PRINT_FILE_KEY`, `TURNSTILE_SECRET`, `SMTP_*`, `DEEPSEEK_API_KEY`. Never in git, never logged.

---

## 14. Monitoring and response

- Alerts to the owner's email: new sign-ups, a card locked or going `held`, the global failure circuit tripping, owner
  login from a new device, uptime check failing, backup failing.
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
| 3 | Better Auth: owner (password + TOTP/passkey), users email + password (`disableSignUp`, Argon2id, Have I Been Pwned, reset links, session revocation), sessions | sign-in, lockout, reset and enumeration tests from section 15 |
| 4 | Rate limiter + Turnstile helpers | limit tests from section 15 |
| 5 | Batches with card codes (HMAC), one-time encrypted print file, sell screen | file downloads once; codes never shown again |
| 6 | Scan routes `/q` `/t`, state screens, counting | state table in section 4 step 1, tracking filters |
| 7 | Card code (step 2), sign-up (step 3), owner approval with approval code (step 4), first sign-in (step 5), card limits, release, replace card | full flow + race test + card-limit and code tests from section 15 |
| 8 | Profiles API (draft and published, section 11.1), publish with cache revalidation, uploads, AI builder (SSRF-safe) | IDOR tests; draft never visible on `/p`; publish shows on another device within 5 s |
| 9 | Analytics rollups, `/go` links, Gaadi Hatao relay | counts match a scripted test |
| 10 | Security test list, ZAP scan, go-live checklist | all pass |

---

## 17. Frontend changes made now (demo only, no backend)

- Login no longer reveals account state before the right password is entered, and the website has no open sign-up:
  unknown emails are told to scan their QR.
- QR IDs are 12 characters (`AR-XXXX-XXXX-XXXX`) with Crockford input cleanup.
- No sign-up anywhere on the public site (no "Set up your QR" buttons); the header and CTA say "Sign in", and the
  sign-in page says "New card? Scan the QR on it".
- Card flow (`src/lib/claims.ts`, `components/flow/claim-flow.tsx`): `/q/{id}` → `/setup/{id}` → "Set up your card"
  → card code (`XXXX-XXXX`, the demo shows the printed code) → sign-up (email, password twice, name, business, phone)
  → "Waiting for approval". Per-card limits are kept in the browser (`readGuard` in `src/lib/admin-store.ts`): 5 wrong
  → 30-minute lock, 10 wrong → On hold, 3 sign-ups per card.
- Owner *Users*: approve (6-digit approval code, shown in the demo), resend, reject (deletes the sign-up, card back to
  Sold), hold. There is no *Create user*. *Codes*: held cards have *Release* (resets the counters).
- First sign-in (`components/flow/activate-form.tsx`, `ApprovalCodeForm`): email + password → 6-digit approval code
  (resend once a minute) → card bound → page-type onboarding. Scanning the card then opens the published page, or
  "Coming soon" with the business name.
- Batch page: *Print file (once)* with the card codes, printable cards with the code on the back; the console never
  shows codes on screen.
- Email + password sign-in (`src/lib/auth.ts`, `components/flow/access-flow.tsx`), forgot password (`/forgot-password`,
  demo shows the emailed link) and reset (`/reset-password`, token read once and removed from the URL, no-referrer),
  change password in *Account*. Rules in `src/lib/password.ts`. Demo passwords are hashed in the browser with
  PBKDF2-SHA256 (600,000 iterations); seeded demo accounts use the demo password shown on the sign-in page.
- A password reset, password change or suspension bumps the account's session version, so older sessions stop working.
- Card states in the owner console: In stock, Sold, Waiting approval, Approved, Active, On hold, Retired. A *Sell*
  action (no email needed). Unsold, waiting and held cards show their own scan screens.
- NFC links (`/t/…`) shown in My QR and the batch export.
- Gaadi Hatao text is Hinglish (Latin script).
- The editor saves a draft; **Publish** copies it to the live page. The dashboard and editor show "Not published yet"
  or "Live", and *View live page* opens the published version (section 11.1; demo stores it in the browser).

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
7. SMS or WhatsApp provider for Gaadi Hatao relays (needs an account and has running costs).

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
