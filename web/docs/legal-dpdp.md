# Desintotap – DPDP Act 2023 and DPDP Rules 2025: what applies and how the product meets it

Written 27 December 2026 for FEAT-004 (Terms of Use, Privacy Notice, consent at card sign-up, account deletion).
This is an engineering summary, not legal advice. **A lawyer should review these pages before launch.**

Pages: [`/privacy`](../src/app/(site)/privacy/page.tsx) (with the cookie list at `/privacy#cookies`) and
[`/terms`](../src/app/(site)/terms/page.tsx). Business facts the client hasn't given live in
[`src/lib/legal.ts`](../src/lib/legal.ts); every one is `null` today and the pages render nothing for it.
`npm run check:release` (in `web/`) lists the empty required fields and exits 1 until they are filled
(`deploy/RUNBOOK.md`, section 18, row 24). The paid-service pages (`/pricing`, `/refunds`, `/contact`, `/shipping`)
and the payment parts of `/terms` and `/privacy` are described in [legal-paid-service.md](legal-paid-service.md).

## 1. Sources (official only, read 27 December 2026)

| Document | Where | Notes |
|---|---|---|
| The Digital Personal Data Protection Act, 2023 (No. 22 of 2023), Gazette of India Extraordinary, Part II, Section 1, No. 25, New Delhi, 11 August 2023 | <https://www.meity.gov.in/static/uploads/2024/06/2bf1f0e9f04e6fb4f8fef35e82c42aa5.pdf> (MeitY) | "received the assent of the President on the 11th August, 2023" |
| Digital Personal Data Protection Rules, 2025, notification **G.S.R. 846(E)**, Ministry of Electronics and Information Technology, New Delhi, 13th November, 2025 (Gazette of India Extraordinary, Part II, Section 3, Sub-section (i), No. 760) | <https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf> (MeitY) | the Rules; English text from page 24 |
| **G.S.R. 844(E)**, 13th November, 2025: establishment of the Data Protection Board of India | <https://www.meity.gov.in/static/uploads/2025/11/cc217843dc3bcb37b2b05bcc3b4e031f.pdf> (MeitY) | "with effect from the date of publication of this notification in the Official Gazette"; head office "in the National Capital Region of India" |
| **G.S.R. 845(E)**, 13th November, 2025: the Board "shall consist of four members" | <https://www.meity.gov.in/static/uploads/2025/11/f6c0837972422cf79d890bfe84cc04d6.pdf> (MeitY) | |

What could not be read:

- <https://www.meity.gov.in/data-protection-framework> is rendered by script; the fetch returned no readable text.
  The PDFs above are the files MeitY hosts under `/static/uploads/`; their text was extracted locally.
- <https://www.indiacode.nic.in/> redirects to `https://indiacode.gov.in/`, which returned no readable content.
- <https://egazette.gov.in/> was not searched (form-based search, no direct link to the notifications).
- The notification that appoints the dates on which the **sections of the Act** come into force (under section 1(2),
  reported elsewhere as G.S.R. 843(E) of 13 November 2025) was **not found on an official source**, so its dates are
  not quoted here. The lawyer should confirm which sections are in force on the launch date.

## 2. Commencement of the Rules, as printed (rule 1)

- Rule 1(2): "Rules 1, 2 and 17 to 21 shall come into force on the date of their publication in the Official Gazette."
  The Gazette issue is dated 13 November 2025.
- Rule 1(3): "Rule 4 shall come into force one year after the date of publication of this Gazette." (Consent Managers.)
- Rule 1(4): "Rules 3, 5 to 16, 22 and 23 shall come into force eighteen months after the date of publication of this
  Gazette." Notice (r. 3), security (r. 6), breach (r. 7), retention (r. 8), contact (r. 9), children (r. 10), rights
  and grievances (r. 14) and transfers (r. 15) are in this group.

The product follows these rules now, before they are in force, so nothing has to change at that date (except the
open items in section 4).

## 3. Obligations and how the product meets them

| # | Obligation | Source | How the product meets it |
|---|---|---|---|
| 1 | Notice with every consent request: the personal data and the purpose, how to withdraw consent and use the grievance process, how to complain to the Board | Act s. 5(1) | The card sign-up form (`src/components/flow/claim-flow.tsx`) shows an itemised list (email and password, name and mobile number, business name, card ID / time / device / network-address hash, the Gaadi Hatao line) and links to `/privacy` and `/terms` (new tab). `/privacy` covers every feature, the rights, the grievance process and the Board. |
| 2 | Notice understandable on its own, "in clear and plain language", with "an itemised description of such personal data" and the purpose, and a link to withdraw consent, exercise rights and complain | Rules r. 3(a)–(c) | Same as row 1: plain short sentences, one item per piece of data; `/privacy` has "Your rights" and "Questions and complaints". |
| 3 | Option to read the notice "in English or any language specified in the Eighth Schedule to the Constitution" | Act s. 5(3), s. 6(3) | **Open.** Only English exists. Translations are a client item (section 4). |
| 4 | Consent "free, specific, informed, unconditional and unambiguous with a clear affirmative action", limited to the data needed | Act s. 6(1) | An unchecked checkbox "I have read the Privacy Notice and agree to the Terms of Use."; Send for approval stays disabled until it is ticked. The server refuses a sign-up without `consent: true` (400, checked before the new/existing-email split, so it reveals nothing about the email). Only the fields the approval needs are asked. |
| 5 | Prove that notice was given and consent obtained | Act s. 6(10) | `users.consent_version` (= `NOTICE_VERSION`, the notice's date) and `users.consented_at`, set for a new account in the sign-up transaction (`src/server/cards/claim.ts`); the `claim.signup` audit row records the request. |
| 6 | Withdraw consent "at any time, with the ease of doing so being comparable to the ease with which such consent was given"; then stop processing | Act s. 6(4), 6(6) | The account can't work without its data, so withdrawal is a deletion request: one button, "Delete my account", on the dashboard's Account page (`POST /api/me/deletion-request`). The owner erases the account (row 11). |
| 7 | Contact details of the person who answers questions about processing, published and given in every rights response | Act s. 6(3), s. 8(9); Rules r. 9 | `LEGAL.grievanceOfficer` in `src/lib/legal.ts`, shown on `/privacy` and `/terms` when set. **Open:** the client has to name the person (section 4). |
| 8 | Reasonable security safeguards, at least: encryption / masking / tokens; access control; "visibility on the accessing of such personal data, through appropriate logs"; continued processing "such as by way of data-backups"; contract terms with Data Processors | Act s. 8(5); Rules r. 6(1)(a)–(g) | Passwords Argon2id; card-flow codes, reset tokens and IP addresses stored as keyed hashes (HMAC); email jobs sealed with AES-256-GCM; HTTPS only; PostgreSQL Row-Level Security on user tables; console sign-in with email + password or a passkey (superadmins and up to 2 admins, role checks on every route) and a password step-up for sensitive actions; insert-only audit log; nightly encrypted backups (age) with an R2 copy that can't be deleted for 30 days. **Open:** processor contracts (section 4). |
| 9 | Keep the logs (and the personal data needed for investigation) "for a period of one year" | Rules r. 6(1)(e) | The audit log is insert-only and never deleted (it stays after an account is erased). Raw scan, click and alert events are deleted after 90 days (`RAW_EVENT_DAYS`); see open item on rule 8(3). |
| 10 | Breach: tell each affected person "without delay" through their account or registered contact, with the details listed; tell the Board without delay and "within seventy-two hours" with the detailed report | Act s. 8(6); Rules r. 7(1), 7(2) | `/privacy` commits to telling the people affected and the Board. The account email is the registered contact (Resend). **Open:** a written breach procedure in `deploy/RUNBOOK.md` section 17 (who decides, the 72-hour Board report, the email text). |
| 11 | Erase personal data when consent is withdrawn or the purpose is no longer served, unless the law requires keeping it; make processors erase it too | Act s. 8(7), s. 12(3) | Owner "Erase account and data" (step-up, typed ERASE, only with an open request; `src/server/owner/erase.ts`): every card retired for good; scan, click and alert events, star ratings and feedback notes, daily totals, uploaded images (rows and files), page, sign-up requests, approval code, pending verification, password, sessions, reset links and the bounce record deleted; the users row anonymised (`Erased account`, `erased-{id}@erased.invalid`, no phone, business, image or page type; `erased_at` set); batches made for the shop lose the business name; the person is emailed. Kept: the audit log (row 9) and encrypted backups until they expire (14 nights on the server, R2 copies deleted after 90 days). Rejected and cancelled sign-ups are deleted at once (existing behaviour). |
| 12 | Retention periods by class (Third Schedule) and the 48-hour warning before erasing for inactivity | Act s. 8(8); Rules r. 8(1), 8(2) | The Third Schedule names large classes (for example "an e-commerce entity having not less than two crore registered users in India"); Desintotap is not in them today. |
| 13 | Retain personal data, "associated traffic data and other logs of the processing for a minimum period of one year from the date of such processing", for the Seventh Schedule purposes, then erase | Rules r. 8(3) | **Open, for the lawyer.** Raw events are deleted after 90 days and erasure deletes an account's events at once; session records are deleted on sign-out. Rule 8(3) comes into force with rules 5 to 16 (rule 1(4)). Decide before then whether these need to be kept for one year (and how, e.g. a sealed security archive), and whether the audit log should be erased after a fixed period. |
| 14 | Effective grievance mechanism; respond within the prescribed period; publish it, "within a reasonable period not exceeding ninety days" | Act s. 8(10), s. 13(1)–(2); Rules r. 14(3) | `/privacy` "Questions and complaints": the contact from `LEGAL` and "We reply within 90 days at the latest." |
| 15 | The Data Principal must use the grievance process before going to the Board | Act s. 13(3) | Said on `/privacy`. |
| 16 | Rights to access (summary, the other Data Fiduciaries and Processors it was shared with), correction, completion, updating and erasure | Act s. 11(1), s. 12 | `/privacy` "Your rights": the processors are listed by name; the shop edits its page itself; corrections of account fields and access requests go to the contact (or the shop when no contact is set); erasure through the Account page. |
| 17 | Publish how to make a request and the identifier needed ("email address, mobile number" are examples) | Rules r. 14(1), 14(5) | `/privacy`: the Account page button for deletion, the contact for the rest, and "use the email you sign in with". |
| 18 | Right to nominate another individual for death or incapacity | Act s. 14; Rules r. 14(4) | `/privacy` explains the right and how to ask. There is no in-app nomination form; requests go to the contact. |
| 19 | Children: verifiable parental consent before processing a child's data; no "tracking or behavioural monitoring of children or targeted advertising directed at children"; a child is "an individual who has not completed the age of eighteen years" | Act s. 2(f), s. 9(1), 9(3); Rules r. 10 | `/terms` and `/privacy`: for adults, 18 or older, no tracking or targeting of children. **Open:** there is no age confirmation on the sign-up form (section 4). Page visitors are counted only with daily-rotated hashes and no profiles. |
| 20 | Complaints to the Data Protection Board of India; the Board works "as far as practicable" as a digital office | Act s. 27(1)(b), s. 28(1); G.S.R. 844(E) | `/privacy` names the Board and when to go to it. No Board URL is given because the sources read don't publish one. |
| 21 | Transfers outside India are allowed unless the Central Government restricts a country by notification; requirements by order for data made available to a foreign State | Act s. 16(1); Rules r. 15 | `/privacy`: "Some of these companies may store or process data outside India." **Open:** confirm each processor's data location and check for any notification under s. 16(1). |
| 22 | Processors only "under a valid contract" | Act s. 8(2); Rules r. 6(1)(f) | **Open:** the client accepts each provider's data-processing terms (Hostinger, Resend, Cloudflare, DeepSeek). |
| 23 | Significant Data Fiduciary duties (DPO, audit, DPIA) | Act s. 10; Rules r. 13 | Apply only if the Central Government notifies Desintotap (or its class) as one. Not applicable unless notified. |
| 24 | Consent Managers | Act s. 6(7)–(9); Rules r. 4 | Not used. People give and withdraw consent directly in the product. |

### Data and processors in the Privacy Notice (from the code)

- Card sign-up: email, password (Argon2id hash only), name, mobile number, business name (optional); with the request
  the card ID, time, user agent and an HMAC of the network address (`claims`).
- Owner approval: the owner sees name, mobile number, email, card ID, time and device and may call the person.
- Gaadi Hatao: the owner's name and number shown on the page; alerts emailed to the sign-in address; alert rows keep the
  time, message index and an HMAC of the sender's network address; vehicle pages are `noindex`.
- Analytics: medium, device class, time and `visitor_hash` (HMAC with a daily salt; salts deleted after 2 days); raw
  events kept 90 days, daily totals kept with the account; no raw IP addresses.
- Star rating (Business and QR Menu pages, `page_reviews`): stars, the optional feedback note (1-3 stars, up to 500
  characters), the time and the same daily `visitor_hash`; the shop sees them in its dashboard; deleted after 180
  days (`LIMITS.reviews.keepDays`, `events.purge` job) and on erasure; Turnstile runs on every rating.
- Sessions: Better Auth keeps the user agent and the network address on each session row until it is deleted.
- Uploads: re-encoded with sharp, random names, unused ones deleted after 24 hours (`src/server/media/gc.ts`).
- AI pre-fill (`src/server/ai/prefill.ts`, `deepseek.ts`), only with `DEEPSEEK_API_KEY`: page type, business name
  (or the person's name), the kinds of links filled in (not their values) and, if given, the website's title,
  description and text excerpt. No email, phone or link values.
- Processors: Hostinger (VPS), Resend (email), Cloudflare Turnstile (robot check), Cloudflare R2 (encrypted backup
  copies; retention from `deploy/backup.sh` and RUNBOOK step 13), DeepSeek (AI text).
- Cookies: `__Secure-dtt.session_token` (30 days shops, 7 days owner), `__Host-dtt_pv` (15 minutes), `dtt_src`
  (60 s), `dtt_uk` (30 s), `dtt_pg` (1 hour), `__Secure-dtt.two_factor` (owner, 10 minutes, Better Auth default),
  `__Secure-dtt.better-auth-passkey` (owner, 5 minutes). Local http development drops the `__Secure-` / `__Host-`
  prefixes.

## 4. Open client items

1. Fill `src/lib/legal.ts`: business name and type, postal address, grievance officer (name, designation, email,
   phone), city for the courts, and the paid-service facts (price, billing, GST, payment, refunds, cancellation,
   delivery) listed in [legal-paid-service.md](legal-paid-service.md) section 4. Then `npm run check:release` must
   pass.
2. A lawyer reviews `/terms` and `/privacy`, including whether to add a limitation of liability (left out on purpose:
   no liability text without a lawyer) and the lawful basis for counting page visitors, Gaadi Hatao alert senders and
   the Turnstile check (people who never consented).
3. Translations of the notice and the consent text into the Eighth Schedule languages the client needs (Act s. 5(3)).
4. Rule 8(3) one-year retention of personal data, traffic data and logs versus the 90-day event purge and immediate
   erasure (row 13); a fixed retention period for the audit log.
5. Data-processing terms with Hostinger, Resend, Cloudflare and DeepSeek, and where each stores data (rows 21, 22).
6. A breach procedure in `deploy/RUNBOOK.md` section 17 with the 72-hour Board report (row 10).
7. An age confirmation at sign-up, if the lawyer wants one beyond the Terms (row 19).
8. Technical follow-up: expired session rows are deleted on sign-out, password change or reset and erasure, but not by
   a scheduled job. (An erased shop's page address stays reserved: only a keyed hash of it is kept in `retired_slugs`,
   so no later shop gets it.)
9. A shop that can't sign in (for example a switched-off account) can't press *Delete my account*. The Privacy Notice
   tells it to write to the grievance contact (or the shop while that is empty). Today the owner handles that by
   checking the request came from the account's email, activating the account, and asking the shop to press the button;
   an owner-started erasure without the button is a possible addition if the client wants it.
