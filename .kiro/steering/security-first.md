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
- Every owner action (approve, reject, export, print file, replace card, role change) writes to the insert-only audit log.

## Frontend

- No secrets, card codes or internal ids in client bundles beyond what the screen needs.
- Do not reveal account state before the right password is entered.
- Show protections in the UI (lockout countdowns, attempt limits), but enforce them on the server.

## Server and deployment

- Mutating route handlers call `assertSameOrigin`; bodies go through `readJson(req, z.strictObject(...))`; the client
  IP comes only from `X-Real-IP` set by Nginx (`TRUST_PROXY=1`), never from `X-Forwarded-For`.
- Owner endpoints answer 404 to everyone else; sensitive owner actions need `requireStepUp` (403
  `step_up_required`).
- No test seam in production: `APP_ENV=production` refuses Cloudflare's test keys, the email capture transport, test
  URL overrides, placeholder secrets and http URLs. Keep it that way.
- Deploy scripts never print a secret; env files are root-only (mode 600); the services run as the non-root
  `designtotap` user with systemd sandboxing; PostgreSQL and Next.js listen on localhost only.

## Before saying a change is done

- Think through how a passer-by, a bot and a logged-in user could abuse it, and say which control stops each.
- Run, in `web/`: `npm run build`, `npm run lint`, `npm run typecheck`, `npm test` (after `npm run db:up`) and
  `npm run test:e2e`; for `deploy/` changes also `powershell -File deploy/test/run.ps1`.
