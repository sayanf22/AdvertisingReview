import { closeDb } from "@/server/db";
import { makeOwnerAccount, makeUserAccount, type AccountState } from "../../support/fixtures";

/**
 * Database fixtures for the browser tests, run with `node --import tsx` in the stack's environment
 * (tests/e2e/support/helpers.ts `fixture()`): prints one JSON line.
 *
 *   owner           an owner with password + TOTP (Better Auth storage format)
 *   user <state>    a card user: pending | approved | active | suspended
 */
async function main() {
  const [command, arg] = process.argv.slice(2);
  let out: unknown;
  if (command === "owner") out = await makeOwnerAccount();
  else if (command === "user") out = await makeUserAccount((arg ?? "active") as AccountState);
  else throw new Error(`unknown fixture: ${command}`);
  process.stdout.write(`\n${JSON.stringify(out)}\n`);
  await closeDb();
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
