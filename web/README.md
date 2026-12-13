# Designtotap – frontend

NFC & QR page platform, built by WhyCreatives. **Frontend only**: accounts, codes, drafts and analytics are demo
data in the browser. The backend plan is in [docs/qr-claim-implementation-plan.md](docs/qr-claim-implementation-plan.md) (QR claim, approval, permanent binding, rate limits, tracking) and [docs/security-and-backend-flow.md](docs/security-and-backend-flow.md) (platform security, API contract). Steering rules in `../.kiro/steering/` make these apply automatically.

## Run

```bash
npm install
npm run dev      # http://localhost:3000
npm run build && npm start
```

## Demo deploy on Cloudflare Workers

The demo is deployed with the OpenNext adapter (`@opennextjs/cloudflare`). Cloudflare Workers Builds runs
`npx wrangler deploy` from the repository root; `../wrangler.jsonc` builds this folder (`npm ci` + `opennextjs-cloudflare build`)
and deploys `.open-next/`. `wrangler.jsonc` here is used by OpenNext and `npm run preview` (local Workers runtime, needs
Node 22.19+). The Worker `name` in both files must match the Worker name in the Cloudflare dashboard.

- Cache Components is off in `next.config.ts`: OpenNext does not fully support it yet, and pages hang on Workers with it on.
- The production backend plan (PostgreSQL on the client's VPS) is unchanged. This Worker serves the frontend demo only.

## Page types (picked on first sign-in)

| Type | Templates (4 each) | Sections |
|---|---|---|
| QR Menu (view only) | Classic menu, Bistro, Café cards, Street food | Header, Menu (photos of the menu by default, or dishes with photos), Note, Buttons |
| Personal | Minimal, Midnight, Studio, Glow | Header, Save contact, About, Buttons |
| Business | Classic, Bold grid, Gallery, Glow | Header, Photos, Buttons, About |
| Gaadi Hatao (car, Hinglish) | Road sign, Clean, Number plate, Night | Plate, One-tap alerts, Call/WhatsApp owner |

Template presets: `src/lib/templates.ts`. Layouts: `src/components/templates/*`.

## Routes

| Area | Route | Screen |
|---|---|---|
| Public | `/` (or `/home` when signed in) | Landing |
| | `/templates` | Studio: page type → template → palette → fine-tune |
| | `/p/[slug]` | Public page (no platform branding) |
| | `/q/[id]`, `/t/[id]`, `/setup/[id]` | QR scan, NFC tap, request (sold QRs only): email and details → waiting for approval → setup code |
| | `/activate` | Enter the setup code emailed after approval, then create a password |
| | `/login` | Email + password sign-in |
| | `/forgot-password`, `/reset-password` | Reset link by email (1 hour, single use) |
| User | `/dashboard/start` | First sign-in: page type, menu style (QR Menu only) and template |
| | `/dashboard` | Home: 7-day stats, page, setup checklist, QR |
| | `/dashboard/editor` | Content (tap a section in the preview to edit it), Design (templates, palettes, fine-tune) and AI pre-fill |
| | `/dashboard/analytics` | Views, QR scans, NFC taps, clicks per button, sources, hours, devices |
| | `/dashboard/qr`, `/dashboard/account` | My QR (PNG/SVG, NFC link), account and page type |
| Owner (hidden) | `/ar-hq/login`, `/ar-hq/*` | Password + authenticator, Sell (mark cards sold), users and approvals (approve emails a setup code; the demo shows it), batches and printable cards, codes |

Signed-in users opening `/` go to their dashboard. The owner console answers 404 without an owner session.

## Demo logins

| Who | Email |
|---|---|
| First sign-in (shows the page-type screen) | `first@demo.in` |
| Business / Menu / Personal / Gadi Hatao | `mehra@demo.in`, `spice@demo.in`, `aarav@demo.in`, `car@demo.in` |
| Pending / Suspended | `new.shop@demo.in` / `fitzone@demo.in` |
| Owner | `/ar-hq/login`, any email, 8+ character password, code `246810` |

Demo password for the seeded accounts: `demo password 2026` (shown on the sign-in page). New accounts create their
own password after the setup code. Setup codes and reset links appear on screen in the demo instead of by email.
Seeded Sold cards were sold to `buyer1@demo.in`, `buyer2@demo.in` … (shown on the request form). Clear site data to reset.
