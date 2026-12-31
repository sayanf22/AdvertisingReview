import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";
import { ALPHABET } from "@/lib/codes";
import { config } from "./config";

/**
 * Server crypto helpers (plan section 3.1, D14, D24).
 *
 * - Approval codes are random, so a keyed fast hash is enough:
 *   `hmac("pepper", userId, code)` = HMAC-SHA256(CARD_PEPPER, "userId:code"). (Cards have no card
 *   code since FEAT-0.)
 * - Other keyed hashes (IP, email) use keys derived from APP_SECRET with HKDF, one key per purpose.
 * - AES-256-GCM for encrypted job payloads (hkdf("job-payload")). PRINT_FILE_KEY is still required by
 *   the config but no longer used: print files hold nothing secret and are not stored.
 * - All randomness comes from the CSPRNG; `randomInt` has no modulo bias.
 */

/**
 * "pepper" = CARD_PEPPER. Every other name is an HKDF key from APP_SECRET with label `hmac:<name>`.
 * "rl" = rate-limit keys (no raw IP or email is stored in rate_limits_app).
 * "scan" = the marker /q and /t hand to /setup for an unknown id they already counted.
 * "page" = the marker a card scan (or a passed page check) hands to /p, /go and alerts for one slug.
 * "slug" = the page address of an erased shop, kept so it is never given to another shop (retired_slugs).
 * "invite" = console invite tokens (console_invites.token_hash).
 * "otp" = the email code a superadmin enters to add or promote a superadmin (console_otps.code_hmac).
 */
export type HmacKey = "pepper" | "ip" | "email" | "rl" | "scan" | "page" | "slug" | "invite" | "otp";

const HKDF_SALT = "designtotap/v1";
const derived = new Map<string, Buffer>();

/** 32-byte key for one purpose, derived from APP_SECRET. Labels are fixed strings in code, never user input. */
export function hkdf(label: string): Buffer {
  let key = derived.get(label);
  if (!key) {
    key = Buffer.from(hkdfSync("sha256", config().APP_SECRET, HKDF_SALT, label, 32));
    derived.set(label, key);
  }
  return key;
}

/**
 * HMAC-SHA256 over the parts joined with ":". Only the last part may contain ":" (it can be an IPv6
 * address or an email), which keeps the encoding unambiguous.
 */
export function hmacWithKey(key: Buffer | string, ...parts: string[]): Buffer {
  if (parts.length === 0) throw new Error("hmac: nothing to hash");
  for (const part of parts.slice(0, -1)) {
    if (part.includes(":")) throw new Error("hmac: only the last part may contain ':'");
  }
  return createHmac("sha256", key).update(parts.join(":"), "utf8").digest();
}

export function hmac(key: HmacKey, ...parts: string[]): Buffer {
  return hmacWithKey(key === "pepper" ? config().CARD_PEPPER : hkdf(`hmac:${key}`), ...parts);
}

/** Constant-time comparison; different lengths are simply unequal. */
export function safeEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

export function sha256(data: string | Uint8Array): Buffer {
  return createHash("sha256").update(data).digest();
}

const IV_BYTES = 12;
const TAG_BYTES = 16;

function assertKey(key: Uint8Array) {
  if (key.length !== 32) throw new Error("AES-256-GCM needs a 32-byte key");
}

/** AES-256-GCM with a random 12-byte IV. Output: iv ‖ tag ‖ ciphertext. `aad` binds the blob to its context. */
export function encrypt(key: Uint8Array, plaintext: string | Uint8Array, aad?: string): Buffer {
  assertKey(key);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
  if (aad !== undefined) cipher.setAAD(Buffer.from(aad, "utf8"));
  const body = typeof plaintext === "string" ? Buffer.from(plaintext, "utf8") : plaintext;
  const ciphertext = Buffer.concat([cipher.update(body), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

/** Inverse of `encrypt`. Throws if the key, the AAD or any byte of the blob is wrong. */
export function decrypt(key: Uint8Array, blob: Uint8Array, aad?: string): Buffer {
  assertKey(key);
  if (blob.length < IV_BYTES + TAG_BYTES) throw new Error("decrypt: input too short");
  const data = Buffer.from(blob);
  const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES });
  decipher.setAuthTag(data.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  if (aad !== undefined) decipher.setAAD(Buffer.from(aad, "utf8"));
  return Buffer.concat([decipher.update(data.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
}

/** PRINT_FILE_KEY as raw bytes (validated to 32 bytes by config). */
export function printFileKey(): Buffer {
  return Buffer.from(config().PRINT_FILE_KEY, "base64");
}

/** Random Crockford Base32 string (QR public ids: 12). 5 bits of entropy per character. */
export function randomCrockford(length: number): string {
  if (!Number.isInteger(length) || length < 1 || length > 64) throw new Error("randomCrockford: bad length");
  let out = "";
  for (let i = 0; i < length; i++) out += ALPHABET[randomInt(ALPHABET.length)];
  return out;
}

/** Random decimal code with leading zeros kept, e.g. the 6-digit approval code. */
export function randomDigits(length = 6): string {
  if (!Number.isInteger(length) || length < 1 || length > 12) throw new Error("randomDigits: bad length");
  return String(randomInt(10 ** length)).padStart(length, "0");
}

/** 32 random bytes (256 bits) as base64url: claim tickets, pending-verification tokens. */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}
