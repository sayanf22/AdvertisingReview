/**
 * Release check before go-live (deploy/RUNBOOK.md, "Before go-live"): the Terms of Use and the Privacy
 * Notice need the business facts in src/lib/legal.ts. Lists every required field that is still empty
 * and exits 1, or exits 0 when all are filled.
 *
 *   npm run check:release
 *
 * Not part of `npm test` and not run by deploy/release.sh: it fails until the client sends the facts.
 */
import { missingLegalFields } from "../src/lib/legal";

const missing = missingLegalFields();
if (missing.length > 0) {
  console.error("Legal details missing in src/lib/legal.ts (the Terms and Privacy Notice need them before launch):");
  for (const field of missing) console.error(`  - ${field}`);
  process.exit(1);
}
console.log("Legal details are filled in.");
