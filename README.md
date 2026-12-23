# Designtotap

NFC & QR page platform (QR Menu, Personal, Business, Gaadi Hatao), built by WhyCreatives.

- App and backend: [`web/`](web/) (Next.js 16.5 + PostgreSQL 19 + a pg-boss worker). Local setup, scripts and tests:
  [web/README.md](web/README.md).
- How it works and why: [web/docs/qr-claim-implementation-plan.md](web/docs/qr-claim-implementation-plan.md) (cards,
  sign-up, approval, binding; section 0 = what was built) and
  [web/docs/security-and-backend-flow.md](web/docs/security-and-backend-flow.md) (platform security, API contract).
- Production server: [`deploy/`](deploy/) (setup script, Nginx, systemd units, backups, release and rollback) and the
  step-by-step [deploy/RUNBOOK.md](deploy/RUNBOOK.md) for the Hostinger KVM 2 VPS. Linux check results:
  [deploy/test/RESULTS.md](deploy/test/RESULTS.md).
- Agent rules: [.kiro/steering/](.kiro/steering/) (security first, backend implementation guide).

```bash
cd web
npm ci
cp .env.example .env
npm run db:up && npm run db:migrate   # needs Docker Desktop
npm run dev                           # and `npm run worker` in a second terminal
```

Tests: `npm test` and `npm run test:e2e` in `web/` (Docker needed). Deployment check: `powershell -File deploy/test/run.ps1`.
