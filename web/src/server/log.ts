/**
 * Structured JSON logger (one line per event, read by journald).
 *
 * Plan section 14: logs never contain card codes, approval codes, passwords, tokens or full emails.
 * Any field whose key looks secret is replaced, and every email address in any string is masked
 * (`a•••@domain`). Pass ids and outcomes, not request bodies.
 */

type Level = "info" | "warn" | "error";
type Fields = Record<string, unknown>;

/** Keys whose values are never written. Matches `code`, `cardCode`, `token`, `password`, `secret`, `cookie`... */
const SECRET_KEY = /code|token|password|secret|cookie|authorization/i;
const EMAIL = /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g;
const MAX_DEPTH = 6;
const MAX_STRING = 2000;
/**
 * Only this much of a string is masked. The email pattern is quadratic on long runs without an `@`, so a
 * long request-derived string must be cut before masking. The 254-character margin (the longest email)
 * keeps an address that crosses MAX_STRING masked.
 */
const MASK_WINDOW = MAX_STRING + 254;

export const REDACTED = "[redacted]";

/** `rahul@shop.in` → `r•••@shop.in`, anywhere in the string. */
export function maskEmails(text: string): string {
  return text.replace(EMAIL, "$1•••@$2");
}

function cleanString(text: string) {
  const cut = text.length > MASK_WINDOW;
  const masked = maskEmails(cut ? text.slice(0, MASK_WINDOW) : text);
  return cut || masked.length > MAX_STRING ? `${masked.slice(0, MAX_STRING)}…` : masked;
}

/** Deep copy with secret-looking keys replaced and emails masked. Safe on cycles, Buffers and Errors. */
export function redact(value: unknown, depth = 0, seen: WeakSet<object> = new WeakSet()): unknown {
  if (typeof value === "string") return cleanString(value);
  if (value === null || typeof value !== "object") {
    return typeof value === "bigint" ? value.toString() : typeof value === "function" ? undefined : value;
  }
  if (seen.has(value)) return "[circular]";
  if (depth >= MAX_DEPTH) return "[truncated]";
  seen.add(value);

  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return `[${value.byteLength} bytes]`;
  if (value instanceof Error) {
    const err = value as Error & { code?: unknown };
    return {
      name: err.name,
      message: cleanString(err.message),
      // Postgres error codes (e.g. 23505) are not secrets; keep them under a neutral key.
      ...(typeof err.code === "string" ? { pgcode: err.code } : {}),
      stack: err.stack ? cleanString(err.stack) : undefined,
      ...(err.cause !== undefined ? { cause: redact(err.cause, depth + 1, seen) } : {}),
    };
  }
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1, seen));

  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value)) {
    out[key] = SECRET_KEY.test(key) ? REDACTED : redact(v, depth + 1, seen);
  }
  return out;
}

function write(level: Level, msg: string, fields?: Fields) {
  const line = JSON.stringify({
    t: new Date().toISOString(),
    level,
    msg: cleanString(msg),
    ...(fields ? (redact(fields) as Fields) : {}),
  });
  (level === "error" ? process.stderr : process.stdout).write(`${line}\n`);
}

export const log = {
  info: (msg: string, fields?: Fields) => write("info", msg, fields),
  warn: (msg: string, fields?: Fields) => write("warn", msg, fields),
  error: (msg: string, fields?: Fields) => write("error", msg, fields),
};
