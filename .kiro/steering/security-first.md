---
inclusion: always
---

# Security first (Designtotap)

Security is the top priority for every change in this project: frontend, backend, infrastructure and copy. The client
expects people near the shop to try to claim QR codes, guess codes and spam sign-ins. Build as if they will.

## Rules for all code

- Never trust the browser. Every server action and route handler re-checks the session, the role and ownership of the
  data it touches. `src/proxy.ts` is only a fast redirect, never the security check.
- Validate every input on the server with zod (types, lengths, formats, URL schemes). Reject unknown fields.
- Parameterised queries only (Drizzle). App connects as a non-owner role; PostgreSQL Row-Level Security on user data.
- Rate limit every public or sensitive endpoint (limits in `web/docs/qr-claim-implementation-plan.md` section 9) and add
  Cloudflare Turnstile, verified server-side, on public forms.
- Secrets only in environment variables. Never log card codes, approval codes, tokens, passwords or full emails.
- Same response for "exists" and "does not exist" on sign-in, claim and lookup endpoints (no enumeration).
- No open redirects: redirect targets come from the database or a fixed allowlist.
- Uploads: type sniffing, size caps, re-encode with sharp, random file names, served with `nosniff`.
- Cookies: `HttpOnly`, `Secure`, `SameSite`; sessions stored server-side and revoked on suspend.
- Keep Next.js and dependencies on the latest patched release; check advisories before release.
- Every owner action (approve, reject, export, sell, replace card, role change) writes to the insert-only audit log.

## Frontend

- No secrets, card codes or internal ids in client bundles beyond what the screen needs.
- Do not reveal account state before the right password is entered.
- Show protections in the UI (lockout countdowns, attempt limits), but enforce them on the server.

## Before saying a change is done

- Think through how a passer-by, a bot and a logged-in user could abuse it, and say which control stops each.
- Run build, lint and the relevant security tests.
