import { eq } from "drizzle-orm";
import { parseArgs } from "node:util";
import readline from "node:readline";
import { OWNER_BASE } from "../src/lib/brand";
import { audit } from "../src/server/audit";
import { hashPassword } from "../src/server/auth/argon2";
import { isEmail, normalizeEmail } from "../src/server/auth/email";
import { passwordRejection } from "../src/server/auth/password-policy";
import { config } from "../src/server/config";
import { closeDb } from "../src/server/db";
import { withSystem } from "../src/server/db/context";
import { consoleCapError } from "../src/server/db/errors";
import { accounts, users } from "../src/server/db/schema";

/**
 * Creates a superadmin (users.role 'owner') from the server command line (plan section 6, D22,
 * console accounts D1):
 *
 *   npm run owner:create -- --email owner@example.com [--name "Owner name"]
 *
 * Asks for the password twice (hidden), applies the password policy (15+ characters, breached-password
 * check), hashes it with Argon2id, and creates an approved, email-verified superadmin who signs in to
 * the console with this email and password. Nothing secret is printed.
 *
 * `--non-interactive` reads the password from OWNER_PASSWORD (tests and the container check only).
 * Refuses when the email already exists, and when there are already 2 superadmins (the database cap).
 */

function ask(question: string, hidden: boolean): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) {
    // Echo nothing while the password is typed.
    (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => {
      if (s.includes(question)) process.stdout.write(question);
    };
  }
  return new Promise((resolve) =>
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(answer);
    }),
  );
}

async function readPassword(nonInteractive: boolean): Promise<string> {
  if (nonInteractive) {
    const value = process.env.OWNER_PASSWORD;
    if (!value) throw new Error("OWNER_PASSWORD is required with --non-interactive");
    return value;
  }
  const first = await ask("Superadmin password (15+ characters): ", true);
  const second = await ask("Repeat the password: ", true);
  if (first !== second) throw new Error("The passwords don't match.");
  return first;
}

async function main() {
  const { values } = parseArgs({
    options: {
      email: { type: "string" },
      name: { type: "string", default: "Owner" },
      "non-interactive": { type: "boolean", default: false },
    },
    strict: true,
  });
  const email = normalizeEmail(values.email ?? "");
  const name = (values.name ?? "Owner").trim().slice(0, 120) || "Owner";
  if (!isEmail(email)) throw new Error("Pass a valid --email.");
  const cfg = config();

  const existing = await withSystem((tx) => tx.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1));
  if (existing.length > 0) throw new Error("An account with this email already exists. Nothing was changed.");

  const password = await readPassword(values["non-interactive"]);
  const problem = await passwordRejection(password, { email, name });
  if (problem) throw new Error(problem);

  const passwordHash = await hashPassword(password);

  const owner = await withSystem(async (tx) => {
    const [row] = await tx
      .insert(users)
      .values({
        name,
        email,
        emailVerified: true,
        twoFactorEnabled: false,
        role: "owner",
        status: "approved",
        approvedAt: new Date(),
      })
      .returning({ id: users.id });
    await tx.insert(accounts).values({ accountId: row!.id, providerId: "credential", userId: row!.id, password: passwordHash });
    await audit(tx, { actorId: row!.id, action: "owner.create", target: `user:${row!.id}`, meta: { via: "cli", role: "superadmin" } });
    return row!;
  });

  process.stdout.write(
    ["", `Superadmin created: ${email} (${owner.id})`, `Sign in at ${cfg.APP_URL}${OWNER_BASE}/login with this email and your password.`, ""].join("\n"),
  );
}

main()
  .then(() => closeDb())
  .catch(async (error: unknown) => {
    // The seat cap (trigger console_seat_guard, drizzle/0013) refused the insert; the transaction rolled back.
    const message =
      consoleCapError(error) === "superadmin_limit"
        ? "There are already 2 superadmins. Nothing was changed."
        : error instanceof Error
          ? error.message
          : String(error);
    process.stderr.write(`owner:create failed: ${message}\n`);
    await closeDb().catch(() => {});
    process.exit(1);
  });
