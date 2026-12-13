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
| QR ID | 12 random characters (Crockford Base32, about 60 bits). Printed as `AR-7K3M-9P2Q-XH4T`. Cannot be guessed. |
| Printed card | QR + printed ID + domain only. **Nothing secret is printed** (no scratch-off panel). |
| Who can claim | Only a QR that shop staff have marked **Sold**, and only from the **buyer's email typed in at the sale**. Unsold stock cannot be claimed at all; any other email gets nowhere. |
| Sign-up | The buyer scans a sold QR and sends a **request**: email, name, business, phone. There is no open sign-up on the website. |
| Password | Set by the user right after entering the setup code. 15–128 characters (NIST SP 800-63B-4), breached-password check, Argon2id. Sign-in is email + password; forgot password by a 1-hour email link. |
| Approval | Every request waits for the owner. The QR is reserved for that request while it waits. |
| Setup code | Created **only when the owner approves**, and **emailed** to the requester. 8 random characters (about 40 bits), shown `XXXX-XXXX`, stored only as a keyed hash, valid 7 days, 5 tries, used once. Entering it proves the person owns the email and activates the account. |
| Binding | When the setup code is entered, the QR is bound to the account permanently. A database trigger blocks any change. The only exception is an owner-only "replace damaged card", which retires the old QR for good. |
| Scans and taps | Counted on the server, at separate URLs for QR (`/q/…`) and NFC (`/t/…`), with bot and prefetch filtering. Accurate enough to ship (section 10). |
| Visual uniqueness | Every QR encodes a different ID, so every pattern is different. Batches can also use a design style (dots, rounded eyes, colour). |

---

## 2. How it works, in plain words

1. **Owner generates a batch** in the owner console, for example 500 codes. Each code gets a random ID.
2. **The printer prints cards**: QR + short ID + `designtotap.in`. Nothing secret is printed. The client writes the
   NFC tag with the NFC link and **locks** it.
3. **Cards go on the shelf** as *In stock*. Scanning one shows "This QR is not activated yet. Buy it at the shop."
   Nothing else can be done with it.
4. **At the sale**, staff scan the card in the console's *Sell* screen and type the **buyer's email**. The card
   becomes *Sold* and can be claimed for 30 days, **only from that email**.
5. **The buyer scans the QR** and sends a request: the same email, name, business name and phone. A request from any
   other email is silently dropped (same screen), so a seen or photographed card is useless to anyone else.
6. **The request waits for the owner**. The QR is reserved for it.
7. **Owner approves.** The server creates a one-time **setup code** and emails it to that address.
8. **The buyer enters the setup code** (from the link in the email, or by scanning the QR again), then **creates a
   password**. The account becomes active and the QR is bound to it permanently.
9. **Then** the user picks QR Menu, Personal, Business or Gaadi Hatao, picks a template and builds the page.
10. **Later** the user signs in with email + password. Forgot password sends a reset link by email.
11. **From then on**, every scan of that QR and every tap of that NFC card opens that page.

```mermaid
stateDiagram-v2
  [*] --> generated: owner creates batch
  generated --> in_stock: cards printed
  in_stock --> sold: staff sells it
  sold --> in_stock: claim window expires (30 days)
  sold --> claim_pending: buyer sends a request
  claim_pending --> sold: owner rejects and releases
  claim_pending --> held: owner rejects as fraud
  claim_pending --> approved: owner approves, setup code emailed
  approved --> active: buyer enters the setup code
  approved --> sold: code expires unused (7 days) and owner releases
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
| `setup_code` | 8 chars Crockford Base32, shown `XXXX-XXXX` | ~40 bits | `HMAC-SHA256(SETUP_PEPPER, code)` | approval email only; created at approval, 7 days, 5 tries, single use |
| `claim_id` | UUIDv7 | – | plain | server only |

- Generated with `crypto.randomInt` / `crypto.getRandomValues` (CSPRNG). Never sequential, never derived from time.
- Why not shorter: with 100,000 codes issued, a random 12-character guess finds one roughly once in 10¹³ tries. With
  the per-IP limits below, guessing is useless.
- Why 8 characters is enough: the code only works for one approved email + QR pair, for 7 days and 5 tries, so a
  guess succeeds about once in 2 × 10¹¹ tries.
- Why HMAC for the setup code and not Argon2id: the code is already high-entropy random data, so a keyed fast hash is
  enough and avoids slow hashing on every attempt. The pepper lives in an environment variable, not the database, so a
  database leak alone does not reveal codes. Comparison is constant-time (`crypto.timingSafeEqual`).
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

- QR, `AR-XXXX-XXXX-XXXX` and the domain text `designtotap.in` (people can check where it goes). Nothing secret:
  no setup code, no scratch-off panel. The print shop can receive the plain list (printed ID, QR link, NFC link).
- Tamper-evident lamination if the card is shown on a counter.

### 3.5 NFC tags

- The client writes `https://designtotap.in/t/{public_id}` and then **permanently locks** the tag
  (NTAG213/215/216 static lock bits), so nobody can rewrite it to a scam link.
- Optional upgrade for anti-cloning: **NTAG 424 DNA** with SUN messages. Each tap adds a fresh AES-signed counter to the
  URL, which the server verifies, so copied tags and replayed links are rejected. Costs more per tag; the plan keeps
  the server ready for it (`/t/{id}?picc_data=…&cmac=…`).

---

## 4. The claim flow, step by step

Every step is a server action or route handler that checks everything again. The browser is never trusted.

### Step 0 · Sale binds the buyer's email (`POST /api/staff/sell`)

- At the counter, staff scan the card on the *Sell* screen and type the **buyer's email** (required, zod email,
  lowercased). One transaction: lock the QR row, check `in_stock`, set `sold`, `sold_at`, `sold_by`,
  `sold_to_email`, audit log.
- Only this email can ever request this QR. This is what makes a seen or photographed card useless to anyone else.
- Wrong email typed at the counter: the owner (not staff) can correct `sold_to_email` while the QR is still `sold`,
  with step-up 2FA and a reason, audit-logged.

### Step 1 · Scan (`GET /q/{id}`)

| QR state | What the visitor sees |
|---|---|
| unknown ID | Generic "This code isn't valid." (same response and timing as other errors) |
| `generated`, `in_stock` | "Not activated yet. Buy it at the shop." No form. |
| `sold` | "Set up your page" → request form (step 2) |
| `claim_pending`, `approved` | Same screen for both: "Waiting for approval" and "I have my setup code" (step 4). No request form. |
| `held` | "This QR is on hold. Contact the shop." |
| `active` + page published | 302 to the page |
| `active` + not published | "Coming soon" with the business name |
| `suspended`, `retired` | "This QR is no longer active." |

### Step 2 · Request (`POST /api/claim/request`)

- Requires a valid Turnstile token (checked with Siteverify on the server). Fields: email, name, business name, phone
  (zod: email format and length, name and business 2–60 characters, phone in E.164, unknown fields rejected).
- Server, in one transaction: lock the QR row (`SELECT … FOR UPDATE`), check state is `sold` and the sale is under
  30 days old, check the per-IP and per-QR limits, then:
  - **email is not the sale email**: record nothing on the QR (it stays `sold`), count it against the IP, alert the
    owner after 3 mismatches on one QR;
  - **new email = sale email**: create the user with `status = pending`, a `claims` row (`status = pending`), set the
    QR `claim_pending` and `claim_id`, audit log, queue "1 new request" to the owner;
  - **existing approved login without a QR, = sale email** (for example created by the owner): a link request; same
    approval steps;
  - **email already has a QR, is waiting, suspended or rejected**: record nothing, log the attempt for the owner.
- The answer is **the same in every case** (text, status code, and padded to the same response time): "Request sent.
  If it's approved, we'll email you a setup code." Nothing reveals whether the email matched or has an account.
- If two requests race on one QR, the row lock and the state check let exactly one in.

### Step 3 · Owner approval (owner console)

- The owner sees: QR ID, batch, sale date, staff member, "same email as the sale" (always true for a recorded request),
  name, business, phone, IP country, device, time between sale and request.
- **Approve** needs a fresh owner session (step-up: authenticator code within the last 10 minutes). One transaction:
  claim `approved`, user `approved`, QR `approved`, create the **setup code** (CSPRNG, 8 characters), store
  `HMAC-SHA256(SETUP_PEPPER, code)` with `expires_at = now() + 7 days`, `tries = 0`, audit log, then queue the
  approval email with the code and a link to `/activate`. The plaintext code exists only in that email (never in logs,
  never on screen).
- **Resend code**: a new code replaces the old one (the old one stops working). Same step-up check.
- **Reject and release**: claim `rejected`, user `rejected` (if new), QR back to `sold` for the real buyer.
- **Reject as fraud**: QR `held`, user `rejected`, IP noted. Only the owner can clear it.

### Step 4 · Setup code, then password (`POST /api/claim/activate/check` → `POST /api/claim/activate`)

- Reached from the email link (`/activate`), by scanning the QR again, or after signing in (the state is shown only
  after the right password; an account without a password can't sign in, so it is sent to `/activate`).
- **4a · check**: Turnstile, email + setup code (normalised with the Crockford rules). One generic answer for a wrong
  email, a wrong code or an account that isn't approved: "That email and setup code don't match." Limits: 5 tries per
  code (then it is dead and the owner must resend), 10 per IP per hour, 20 per email per day. A right code returns an
  **activation ticket**: 32 random bytes, stored hashed, 15 minutes, bound to this claim, in an
  `HttpOnly; Secure; SameSite=Strict` cookie. The code is not used up yet.
- **4b · password**: ticket + new password (twice in the UI). Password rules (NIST SP 800-63B-4, section 6.1) checked
  on the server. One transaction: lock the QR and user rows, check the QR is `approved` and bound to this claim, hash
  the password (Argon2id), mark the setup code used, delete the ticket, set QR `active` and
  `qr_codes.account_id = user.id` (**permanent**), `users.email_verified = true`, `activated_at = now()`, audit log,
  start a new session, send the welcome email.

### Step 5 · First use and later sign-ins

- The user chooses the page type (`menu | personal | business | vehicle`), then a template, then builds the page.
  Publishing makes the QR open the page.
- Later: sign in with email + password; forgot password by email link (section 6).

```mermaid
sequenceDiagram
  participant B as Buyer
  participant St as Staff
  participant S as Server
  participant O as Owner
  St->>S: sell QR, buyer email (sold_to_email)
  B->>S: GET /q/{id}
  S-->>B: state = sold → request form
  B->>S: email, name, business, phone + Turnstile
  S->>S: email = sold_to_email? → pending user + claim, QR claim_pending
  S-->>B: "request sent" (same answer either way)
  S-->>O: "new request" email
  O->>S: approve (with fresh 2FA)
  S->>S: create setup code (HMAC stored), QR approved
  S-->>B: approval email with setup code
  B->>S: email + setup code + Turnstile
  S-->>B: activation ticket (HttpOnly, 15 min)
  B->>S: ticket + new password
  S->>S: Argon2id hash, code used, QR active, binding written (permanent), session started
  B->>S: choose type → build page → publish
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
| Sign-up | Only via a request on a sold QR from the sale email, approved by the owner, then setup code + password (section 4), or created by the owner (then setup code + password) | Created once from the server command line |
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
  disableSignUp: true,                    // accounts are created only inside the claim transaction
  requireEmailVerification: true,         // set true by the setup code (it proves the inbox)
  minPasswordLength: 15,
  maxPasswordLength: 128,
  password: { hash: argon2idHash, verify: argon2idVerify }, // @node-rs/argon2, m=19456, t=2, p=1
  resetPasswordTokenExpiresIn: 60 * 60,   // 1 hour
  revokeSessionsOnPasswordReset: true,
  sendResetPassword: ({ user, url }) => { void queueEmail(user.email, "reset", url) }, // not awaited: no timing leak
},
plugins: [haveIBeenPwned(), twoFactor() /* owner */, passkey() /* owner */],
```

- **Sign-in** answers "Email or password is incorrect." for an unknown email, a wrong password and an account without a
  password, and always runs one password hash so the timing is the same. The account state (pending, suspended, setup
  code still needed) is shown only after the right password.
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
| `staff` (shop counter, optional) | see stock, mark QRs Sold, see their own sales | approve requests, send setup codes, export, see user data |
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
- The print file (PDF for the printer + CSV for the print shop) holds only printed IDs, QR links and NFC links. It
  contains nothing secret, so it can be downloaded again.
- Setup codes are never in a batch or a print file. They are created one at a time at approval and exist in plain text
  only in the approval email. The console never shows them.

---

## 8. Threat model

| # | Who / what | Attack | Controls |
|---|---|---|---|
| 1 | Passer-by in the shop | Scans a QR on the shelf and tries to claim it | Unsold codes cannot be claimed at all (`in_stock`). |
| 2 | Passer-by | Photographs a card, waits until it is sold, then requests it first | The QR accepts a request only from the email typed at the sale. Any other email changes nothing (the QR stays `sold`, the buyer is not blocked) and gets the same screen, so the attacker can't even tell it failed. The setup code goes only to the sale email, so the attacker would need the buyer's inbox. Owner approval is a second, independent check. |
| 2a | Attacker | Guesses the buyer's email | They still need the setup code, which is sent only to that inbox; mismatches are counted and alert the owner. |
| 2b | Attacker | Reads someone's sale email over their shoulder and requests first | The request would be from the buyer's own email: approval sends the code to the buyer, not the attacker. The attacker gains nothing. |
| 3 | Attacker online | Guesses setup codes | Codes exist only after approval, work only with the approved email, 40-bit, 5 tries then dead, 7-day expiry, per-IP and per-email limits, Turnstile, one generic error. |
| 4 | Attacker online | Guesses QR IDs to find valid ones | 60-bit IDs, identical "not valid" response, unknown-ID lookups limited per IP, then Turnstile. |
| 5 | Two buyers | Race to request the same QR | Row lock + state check in one transaction; only one request per QR can be open. |
| 6 | Bot | Mass sign-ups or requests | No open sign-up. Requests need a sold QR + Turnstile + per-IP and per-QR limits, and still need owner approval; the account works only after the emailed setup code is entered. |
| 7 | Attacker | Email bombing (sends codes to someone's inbox) | 3 codes per email per 15 min, 10 per day; per-IP limits; Turnstile. |
| 8 | Attacker | Guesses or sprays passwords (credential stuffing) | 15-character minimum, breached-password check, Argon2id, 5 failures per 15 min per account and per IP then lock 15 min and email the user, Turnstile after 3 failures, global circuit breaker. |
| 8a | Attacker | Steals or reuses a reset link | Random 32-byte token, stored hashed, 1 hour, single use, `Referrer-Policy: no-referrer`, removed from the address bar, all sessions revoked after reset, user emailed "your password was changed". |
| 9 | Attacker | Finds out which emails have accounts | Same answer and timing for every email on sign-in, request, setup code and forgot password. State is shown only after the right password. |
| 10 | Attacker | Steals a session | `HttpOnly` cookies, nonce-based CSP, no user HTML, short owner sessions, revoke on suspend. |
| 11 | Attacker site | CSRF on actions | Server Actions' built-in Origin check (keep Next.js patched: an `Origin: null` bypass was fixed in 2026), SameSite cookies, Origin check on route handlers too. |
| 12 | Logged-in user | Edits someone else's page or reads their analytics (IDOR) | Ownership check in every handler + PostgreSQL RLS. IDs are never taken from the client for ownership. |
| 13 | Attacker | Finds and attacks the owner console | 404 without session, optional IP allowlist, Turnstile, password + TOTP/passkey, lockout, login alerts. |
| 14 | Insider (staff) | Claims or resells codes | Staff cannot approve requests or see setup codes. Sales are logged per staff member. |
| 15 | Leaked database | Setup codes, OTPs | Setup codes are HMAC'd with a pepper outside the DB; OTPs hashed; owner password Argon2id; backups encrypted. |
| 16 | Scammer | Sticks a fake QR over a real one (quishing) | Domain printed on the card; pages only on `designtotap.in`; no login is ever asked on a scanned page except the claim; tamper-evident lamination; tell buyers to check the domain. Consider registering obvious look-alike domains. |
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
| `POST /api/claim/request` | QR | 1 open request; 3 / day | "Waiting for approval" screen |
| | IP | 5 / hour, 20 / day | 429 |
| | global | 100 / hour | Turnstile forced for everyone, owner alerted |
| | QR | 3 requests from a non-sale email | owner alerted |
| `POST /api/claim/activate/check` | code | 5 wrong | code dead, owner must resend |
| | IP | 10 / hour | 429 |
| | email | 20 / day | 429 |
| | global | 200 wrong / hour | Turnstile forced for everyone, owner alerted |
| approval email (resend code) | account | 5 / day | owner told to wait |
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
                 created_at, approved_at, approved_by, activated_at
batches          id, name, size, design jsonb, created_by, created_at
qr_codes         id uuid pk, public_id char(12) unique, batch_id fk,
                 status (generated|in_stock|sold|claim_pending|approved|active|held|suspended|retired),
                 sold_at, sold_by fk users, sold_to_email citext, claim_id fk,
                 account_id fk users (set once), created_at
activation_tickets token_hash pk, claim_id fk, expires_at (15 min)
account, verification   (Better Auth: Argon2id password hash in account.password; reset tokens in verification)
claims           id uuid pk, qr_id fk, user_id fk, email, name, business, phone,
                 kind (new_account|link), status (pending|approved|rejected|activated),
                 ip_hash, user_agent, created_at, decided_at, decided_by, decision_note
setup_codes      id uuid pk, claim_id fk unique, code_hmac bytea, expires_at, tries int, used_at,
                 created_at, created_by   (one live code per claim; resend replaces it)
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
| POST | `/api/claim/request` | anyone with Turnstile | email + details on a sold QR → pending request (same answer for every email) |
| POST | `/api/claim/activate/check` | anyone with Turnstile | email + emailed setup code → 15-minute activation ticket cookie |
| POST | `/api/claim/activate` | activation ticket | new password → QR active, permanent binding, session |
| POST | `/api/auth/sign-in/email`, `/api/auth/request-password-reset`, `/api/auth/reset-password`, `/api/auth/change-password` | Better Auth | email + password sign-in, forgot, reset, change |
| POST | `/api/auth/*` | Better Auth | sign-in codes, sessions, owner 2FA |
| GET/PUT | `/api/me/profile` | user | own **draft** only; GET also returns `published_at`, `has_unpublished_changes` |
| POST | `/api/me/publish` | approved user | copies draft → published, revalidates `/p/{slug}` and the `/q` cache (section 11.1) |
| GET | `/api/me/analytics?days=` | user | own stats only |
| GET | `/go/:linkId` | anyone | counted redirect for https links |
| POST | `/api/events` | anyone | beacon for approximate clicks and Gaadi Hatao alerts |
| POST | `/api/alerts/:qrId` | anyone with Turnstile | Gaadi Hatao relay |
| * | `/api/owner/*` | owner (step-up for sensitive) | batches, print file, sell, requests (approve → email setup code, resend, reject, hold), users, replace card, audit |
| POST | `/api/staff/sell` | staff or owner | marks a QR Sold |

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
- **Secrets** in `/etc/designtotap/env` (mode 600): `DATABASE_URL`, `BETTER_AUTH_SECRET`, `SETUP_PEPPER`,
  `TURNSTILE_SECRET`, `SMTP_*`, `DEEPSEEK_API_KEY`. Never in git, never logged.

---

## 14. Monitoring and response

- Alerts to the owner's email: new requests, a setup code dying after 5 wrong tries, a QR going `held`, the global failure circuit tripping, owner login from a new
  device, uptime check failing, backup failing.
- Logs: structured JSON, no OTPs, no setup codes, no full emails in logs (hash or mask).
- Incident playbook: suspend account → revoke sessions → `held` the QR → check audit log → decide release or
  replacement.

---

## 15. Security testing before go-live

| Test | Pass when |
|---|---|
| Brute-force a setup code with a script | code dead after 5 wrong tries, IP limited, same error throughout |
| Use a valid setup code with a different email | refused with the generic error |
| Use a setup code after 7 days, or a second time | refused |
| Request on an in-stock QR | refused, no form shown |
| Two parallel requests on one QR | exactly one request exists |
| Request with an email that already has an account vs a new email | identical response; QR unchanged in the first case |
| Request a sold QR with an email that isn't the sale email | same screen; QR stays `sold`; nothing in the owner queue |
| Sign in before activation | "Email or password is incorrect" (no password exists yet) |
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
| 5 | Batches, print file (IDs and links only), sell screen | print file has no secrets |
| 6 | Scan routes `/q` `/t`, state screens, counting | state table in section 4 step 1, tracking filters |
| 7 | Request (step 2), owner approval with emailed setup code (step 3), activation (step 4), replace card | full flow + race test + setup-code tests from section 15 |
| 8 | Profiles API (draft and published, section 11.1), publish with cache revalidation, uploads, AI builder (SSRF-safe) | IDOR tests; draft never visible on `/p`; publish shows on another device within 5 s |
| 9 | Analytics rollups, `/go` links, Gaadi Hatao relay | counts match a scripted test |
| 10 | Security test list, ZAP scan, go-live checklist | all pass |

---

## 17. Frontend changes made now (demo only, no backend)

- Login no longer reveals account state before the right password is entered, and the website has no open sign-up:
  unknown emails are told to scan their QR.
- QR IDs are 12 characters (`AR-XXXX-XXXX-XXXX`) with Crockford input cleanup.
- *Sell* requires the buyer's email; only that email can request the card (`soldTo`, demo cards are sold to
  `buyerN@demo.in`, shown on the request form as a demo hint).
- Claim flow (`src/lib/claims.ts`, `components/flow/claim-flow.tsx`, `activate-form.tsx`, `/activate`): a sold QR opens
  a request form (email, name, business, phone) → "Waiting for approval" → the owner approves in *Users* and a setup
  code (`XXXX-XXXX`) is "emailed" (the demo shows it in the console and on the activate form) → setup code → create a
  password → the QR is bound and page-type onboarding opens.
- Email + password sign-in (`src/lib/auth.ts`, `components/flow/access-flow.tsx`), forgot password (`/forgot-password`,
  demo shows the emailed link) and reset (`/reset-password`, token read once and removed from the URL, no-referrer),
  change password in *Account*. Rules in `src/lib/password.ts`. Demo passwords are hashed in the browser with
  PBKDF2-SHA256 (600,000 iterations); seeded demo accounts use the demo password shown on the sign-in page.
- A password reset, password change or suspension bumps the account's session version, so older sessions stop working.
- QR states in the owner console: In stock, Sold, Waiting approval, Code sent, Active, Held, Retired. A *Sell* action.
  Unsold and held QRs show their own scan screens.
- Printed cards and the batch export carry no setup code; there is no scratch-off panel or one-time print file.
- NFC links (`/t/…`) shown in My QR and the batch export.
- Gaadi Hatao text is Hinglish (Latin script).
- The editor saves a draft; **Publish** copies it to the live page. The dashboard and editor show "Not published yet"
  or "Live", and *View live page* opens the published version (section 11.1; demo stores it in the browser).

---

## 18. Open questions for the client

1. ~~How to stop someone who saw a sold card from requesting it first~~ **Decided:** staff type the buyer's email at
   the sale and only that email can request the card (section 4, step 0). Buyers without an email can't set up a
   card; confirm that is acceptable, or the owner creates the login for them.
2. Who marks cards Sold at the counter: the owner only, or shop staff accounts?
3. Claim window after a sale: 30 days is the default. Change it?
4. When the owner creates a login in advance, it is treated as approved and the setup code is emailed at once. Is that
   right, or should the owner approve again when the person scans their QR?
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
