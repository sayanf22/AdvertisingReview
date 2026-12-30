/**
 * Password rules, shared by the screens (instant feedback) and the server (src/server/auth/password-policy.ts,
 * which also checks Have I Been Pwned and decides). Passwords are hashed only on the server (Argon2id).
 *
 * Rules follow NIST SP 800-63B-4 (final, July 2025) for a password used on its own:
 * at least 15 characters, up to 128, any characters (spaces allowed), no composition rules,
 * no forced expiry, and a check against common or breached passwords whenever one is set.
 */

export const PASSWORD_MIN = 15;
export const PASSWORD_MAX = 128;

/** A small local list; the server also checks Have I Been Pwned (k-anonymity, only a hash prefix leaves the server). */
const common = [
  "password", "passw0rd", "123456", "12345678", "123456789", "1234567890", "qwerty", "qwertyuiop", "iloveyou",
  "admin", "welcome", "letmein", "abc123", "111111", "000000", "india", "desintotap", "designtotap", "advertisingreview",
];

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
