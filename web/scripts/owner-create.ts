import { createOTP } from "@better-auth/utils/otp";
import { generateRandomString, symmetricEncrypt } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { parseArgs } from "node:util";
import readline from "node:readline";
import { brand } from "../src/lib/brand";
import { audit } from "../src/server/audit";
import { hashPassword } from "../src/server/auth/argon2";
import { isEmail, normalizeEmail } from "../src/server/auth/email";
import { passwordRejection } from "../src/server/auth/password-policy";
import { config } from "../src/server/config";
import { closeDb } from "../src/server/db";
import { withSystem } from "../src/server/db/context";
import { accounts, twoFactors, users } from "../src/server/db/schema";

/**
 * Creates the platform owner once, from the server command line (plan section 6, D22):
 *
 *   npm run owner:create -- --email owner@example.com [--name "Owner name"]
 *
 * Asks for the password twice (hidden), applies the password policy (15+ characters, breached-password
 * check), hashes it with Argon2id, and creates the owner with two-factor already on: the TOTP secret
 * and 10 backup codes are stored exactly as Better Auth's twoFactor plugin stores them
 * (symmetricEncrypt with BETTER_AUTH_SECRET; backup codes as an encrypted JSON array). The
 * authenticator link and the backup codes are printed once and never again.
 *
 * `--non-interactive` reads the password from OWNER_PASSWORD (tests and the container check only).
 * Refuses when the email already exists.
 */

const TOTP_DIGITS = 6;
const TOTP_PERIOD = 30;
const BACKUP_CODES = 10;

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
  const first = await ask("Owner password (15+ characters): ", true);
  const second = await ask("Repeat the password: ", true);
  if (first !== second) throw new Error("The passwords don't match.");
  return first;
}

/** Same generator and format as Better Auth's twoFactor plugin (xxxxx-xxxxx, a-z A-Z 0-9). */
function backupCodes(): string[] {
  return Array.from({ length: BACKUP_CODES }, () => {
    const code = generateRandomString(10, "a-z", "0-9", "A-Z");
    return `${code.slice(0, 5)}-${code.slice(5)}`;
  });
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

  const secret = generateRandomString(32);
  const codes = backupCodes();
  const [passwordHash, encryptedSecret, encryptedCodes] = await Promise.all([
    hashPassword(password),
    symmetricEncrypt({ key: cfg.BETTER_AUTH_SECRET, data: secret }),
    symmetricEncrypt({ key: cfg.BETTER_AUTH_SECRET, data: JSON.stringify(codes) }),
  ]);

  const owner = await withSystem(async (tx) => {
    const [row] = await tx
      .insert(users)
      .values({
        name,
        email,
        emailVerified: true,
        twoFactorEnabled: true,
        role: "owner",
        status: "approved",
        approvedAt: new Date(),
      })
      .returning({ id: users.id });
    await tx.insert(accounts).values({ accountId: row!.id, providerId: "credential", userId: row!.id, password: passwordHash });
    await tx.insert(twoFactors).values({ userId: row!.id, secret: encryptedSecret, backupCodes: encryptedCodes, verified: true });
    await audit(tx, { actorId: row!.id, action: "owner.create", target: `user:${row!.id}`, meta: { via: "cli" } });
    return row!;
  });

  const uri = createOTP(secret, { digits: TOTP_DIGITS, period: TOTP_PERIOD }).url(brand.name, email);
  process.stdout.write(
    [
      "",
      `Owner created: ${email} (${owner.id})`,
      "",
      "Add this to your authenticator app (shown once):",
      `otpauth: ${uri}`,
      "",
      "Backup codes (each works once; store them offline, shown once):",
      ...codes.map((c) => `backup: ${c}`),
      "",
    ].join("\n"),
  );
}

main()
  .then(() => closeDb())
  .catch(async (error: unknown) => {
    process.stderr.write(`owner:create failed: ${error instanceof Error ? error.message : String(error)}\n`);
    await closeDb().catch(() => {});
    process.exit(1);
  });
