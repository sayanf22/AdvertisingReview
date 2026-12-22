import { createHash } from "node:crypto";
import { passwordProblem } from "@/lib/password";
import { config } from "../config";
import { log } from "../log";

/**
 * One password policy for every place a password is set (D8): card sign-up, reset, change and the
 * owner CLI.
 *
 * 1. The shared rules in src/lib/password.ts (NIST SP 800-63B-4: 15–128 characters, no composition
 *    rules, common words and runs, nothing built from the email, name or business name). The browser
 *    shows the same messages before submitting.
 * 2. Have I Been Pwned range API with k-anonymity: only the first 5 hex characters of the SHA-1 leave
 *    the server, with `Add-Padding`. If the check can't run, the password is refused (fail closed).
 */

const HIBP_DEFAULT = "https://api.pwnedpasswords.com/range/";
const TIMEOUT_MS = 5_000;

export const BREACHED = "This password has appeared in a data breach. Choose a different one.";
export const HIBP_UNAVAILABLE = "We couldn't check this password right now. Try again in a minute.";

export type PasswordContext = { email?: string | null; name?: string | null; business?: string | null };

/** Number of times the password appears in HIBP; throws when the service can't be reached. */
async function breachCount(password: string): Promise<number> {
  const digest = createHash("sha1").update(password, "utf8").digest("hex").toUpperCase();
  const prefix = digest.slice(0, 5);
  const suffix = digest.slice(5);
  const res = await fetch(`${config().HIBP_API_URL ?? HIBP_DEFAULT}${prefix}`, {
    headers: { "Add-Padding": "true", "User-Agent": "designtotap-password-check" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`hibp status ${res.status}`);
  const body = await res.text();
  for (const line of body.split(/\r?\n/)) {
    const [hashSuffix, count] = line.trim().split(":");
    if (hashSuffix === suffix) return Number(count) || 0;
  }
  return 0;
}

/** The message to show, or undefined when the password is acceptable. */
export async function passwordRejection(password: string, ctx: PasswordContext = {}): Promise<string | undefined> {
  const local = passwordProblem(password, {
    email: ctx.email ?? undefined,
    name: ctx.name ?? undefined,
    business: ctx.business ?? undefined,
  });
  if (local) return local;
  try {
    if ((await breachCount(password)) > 0) return BREACHED;
  } catch (error) {
    log.warn("breached-password check unavailable", { error });
    return HIBP_UNAVAILABLE;
  }
  return undefined;
}

export class PasswordRejected extends Error {
  name = "PasswordRejected";
}

/** Throws PasswordRejected with the user-facing message. */
export async function assertPasswordAcceptable(password: string, ctx: PasswordContext = {}): Promise<void> {
  const problem = await passwordRejection(password, ctx);
  if (problem) throw new PasswordRejected(problem);
}
