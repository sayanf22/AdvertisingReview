/**
 * Release check before go-live (deploy/RUNBOOK.md, "Before go-live"): the Terms of Use and the Privacy
 * Notice need the business facts in src/lib/legal.ts. Lists every required field that is still empty
 * and exits 1, or exits 0 when all are filled.
 *
 *   npm run check:release
 *
 * Not part of `npm test`. deploy/release.sh runs it when APP_ENV=production and stops the release (before
 * the backup, migration and switch) while it fails, unless ALLOW_MISSING_LEGAL=1 is set, which only warns.
 */
import { missingLegalFields } from "../src/lib/legal";

const missing = missingLegalFields();
if (missing.length > 0) {
  console.error("Legal details missing in src/lib/legal.ts (the Terms and Privacy Notice need them before launch):");
  for (const field of missing) console.error(`  - ${field}`);
  process.exit(1);
}
console.log("Legal details are filled in.");
