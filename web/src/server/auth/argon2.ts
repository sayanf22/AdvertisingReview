import { hash, verify } from "@node-rs/argon2";

/**
 * Password hashing (plan section 6): Argon2id, m = 19 MiB, t = 2, p = 1 (OWASP minimum), unique random
 * salt per hash. Argon2id is the library default algorithm; the PHC string starts with `$argon2id$`.
 * Used by Better Auth (`emailAndPassword.password`), the card sign-up, the custom sign-in and the
 * owner CLI.
 */

const OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1, outputLen: 32 } as const;

export function hashPassword(password: string): Promise<string> {
  return hash(password, OPTIONS);
}

/** Constant-time compare inside the library; a malformed stored hash is simply "no match". */
export async function verifyPassword(stored: string, password: string): Promise<boolean> {
  try {
    return await verify(stored, password);
  } catch {
    return false;
  }
}
