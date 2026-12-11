# AdvertisingReview – frontend

NFC & QR page platform, built by WhyCreatives. **Frontend only**: accounts, codes, drafts and analytics are demo
data in the browser. The backend plan is in [docs/qr-claim-implementation-plan.md](docs/qr-claim-implementation-plan.md) (QR claim, approval, permanent binding, rate limits, tracking) and [docs/security-and-backend-flow.md](docs/security-and-backend-flow.md) (platform security, API contract). Steering rules in `../.kiro/steering/` make these apply automatically.

## Run

```bash
npm install
npm run dev      # http://localhost:3000
npm run build && npm start
```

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
| | `/q/[id]`, `/t/[id]`, `/setup/[id]` | QR scan, NFC tap, setup code (sold QRs only), email, approval |
| | `/login` | Email code, request access, waiting for approval |
| User | `/dashboard/start` | First sign-in: page type, menu style (QR Menu only) and template |
| | `/dashboard` | Home: 7-day stats, page, setup checklist, QR |
| | `/dashboard/editor` | Content (tap a section in the preview to edit it), Design (templates, palettes, fine-tune) and AI pre-fill |
| | `/dashboard/analytics` | Views, QR scans, NFC taps, clicks per button, sources, hours, devices |
| | `/dashboard/qr`, `/dashboard/account` | My QR (PNG/SVG, NFC link), account and page type |
| Owner (hidden) | `/ar-hq/login`, `/ar-hq/*` | Password + authenticator, Sell (mark cards sold), users and approvals, batches with one-time print file, codes |

Signed-in users opening `/` go to their dashboard. The owner console answers 404 without an owner session.

## Demo logins

| Who | Email |
|---|---|
| First sign-in (shows the page-type screen) | `first@demo.in` |
| Business / Menu / Personal / Gadi Hatao | `mehra@demo.in`, `spice@demo.in`, `aarav@demo.in`, `car@demo.in` |
| Pending / Suspended | `new.shop@demo.in` / `fitzone@demo.in` |
| Owner | `/ar-hq/login`, any email, 8+ character password, code `246810` |

The sign-in code is shown on screen in the demo. Clear site data to reset.
