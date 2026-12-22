/**
 * Password rules and DEMO hashing. Isomorphic: the rules (`passwordProblem`, `PASSWORD_MIN/MAX`,
 * `passwordStrength`) also run on the server (src/server/auth/password-policy.ts). The PBKDF2 demo
 * helpers below stay until the demo screens stop importing them (plan.md B3/E3).
 *
 * Rules follow NIST SP 800-63B-4 (final, July 2025) for a password used on its own:
 * at least 15 characters, up to 128, any characters (spaces allowed), no composition rules,
 * no forced expiry, and a check against common or breached passwords whenever one is set.
 *
 * DEMO: hashed in the browser with PBKDF2-SHA256 (600,000 iterations, random 16-byte salt) so no
 * plain password is ever stored, even in the demo. PRODUCTION: hashed on the server with Argon2id
 * (19 MiB, t=2, p=1, OWASP minimum) through Better Auth, plus the Have I Been Pwned plugin.
 */

export const PASSWORD_MIN = 15;
export const PASSWORD_MAX = 128;
const ITERATIONS = 600_000;

/** Demo-only password for the seeded demo accounts (they were "activated" before this build). */
export const DEMO_PASSWORD = "demo password 2026";

export type PasswordHash = { alg: "pbkdf2-sha256"; iter: number; salt: string; hash: string };

/** A small local list; production also checks Have I Been Pwned (k-anonymity, only a hash prefix leaves the server). */
const common = [
  "password", "passw0rd", "123456", "12345678", "123456789", "1234567890", "qwerty", "qwertyuiop", "iloveyou",
  "admin", "welcome", "letmein", "abc123", "111111", "000000", "india", "designtotap", "advertisingreview",
];

const b64 = (buf: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Returns a message when the password can't be used, or undefined when it is fine. */
export function passwordProblem(pw: string, ctx: { email?: string; name?: string; business?: string } = {}): string | undefined {
  const chars = [...pw].length;
  if (chars < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters. A few words with spaces is easy to remember.`;
  if (chars > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters.`;
  const flat = pw.toLowerCase().replace(/[^a-z0-9]/g, "");
  // What is left after removing known words, runs like 1234/abcd, and repeats must still be long enough.
  const strip = (s: string, words: string[]) => words.reduce((r, w) => r.split(w).join(""), s).replace(/(.)\1+/g, "$1");
  const runs = ["0123456789", "123456789", "12345678", "1234567", "123456", "12345", "1234", "123", "abcdef", "abcd", "qwerty", "asdf"];
  if (new Set(flat).size <= 4 || /^(.+?)\1+$/.test(flat)) return "That password is too easy to guess. Try a few unrelated words.";
  if (strip(flat, [...common, ...runs]).length < 8) return "That password is too common. Try a few unrelated words.";
  const local = ctx.email?.split("@")[0]?.toLowerCase().replace(/[^a-z0-9]/g, "");
  const parts = [local, ctx.name, ctx.business, ...(ctx.name?.split(/\s+/) ?? []), ...(ctx.business?.split(/\s+/) ?? [])]
    .map((v) => v?.toLowerCase().replace(/[^a-z0-9]/g, ""))
    .filter((v): v is string => !!v && v.length >= 4);
  if (parts.length && strip(flat, [...parts, ...runs]).length < 8) return "Don't build the password from your email, name or business name.";
  return undefined;
}

/** Rough strength for the meter (0–4). The rules above decide what is allowed. */
export function passwordStrength(pw: string) {
  const n = [...pw].length;
  if (!n) return 0;
  const words = pw.trim().split(/\s+/).filter((w) => w.length >= 3).length;
  return Math.min(4, (n >= PASSWORD_MIN ? 2 : n >= 10 ? 1 : 0) + (n >= 20 ? 1 : 0) + (words >= 3 || /[^a-z\s]/i.test(pw) ? 1 : 0));
}

async function derive(pw: string, salt: Uint8Array, iter: number) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw.normalize("NFKC")), "PBKDF2", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations: iter }, key, 256);
}

export async function hashPassword(pw: string): Promise<PasswordHash> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { alg: "pbkdf2-sha256", iter: ITERATIONS, salt: b64(salt), hash: b64(await derive(pw, salt, ITERATIONS)) };
}

/** Constant-time compare of the derived bytes. */
export async function verifyPassword(pw: string, stored: PasswordHash) {
  const a = new Uint8Array(await derive(pw, unb64(stored.salt), stored.iter));
  const b = unb64(stored.hash);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

/** SHA-256 of a token, for storing reset tokens without keeping the token itself. */
export async function sha256(text: string) {
  return b64(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

/** 32 random bytes as URL-safe text. */
export function randomToken() {
  return b64(crypto.getRandomValues(new Uint8Array(32))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
