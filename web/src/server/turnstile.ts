import { randomUUID } from "node:crypto";
import { config } from "./config";
import { DIRECT } from "./http/ip";
import { log } from "./log";

/**
 * Cloudflare Turnstile, verified on the server (D13). The widget token travels in the JSON body field
 * `turnstileToken` (app endpoints) or the header `x-turnstile-token` (Better Auth endpoints).
 *
 * Fails closed: a missing token, a network error, a timeout or any non-success answer is a failure.
 * Tokens are single-use (Cloudflare rejects a replay); the widget is reset after every submit.
 *
 * The hostname and action checks are skipped only for Cloudflare's dummy test secret outside
 * production, because the dummy keys answer `example.com` and no action.
 */

export const TURNSTILE_HEADER = "x-turnstile-token";
/** The answer when a check is missing or failed (app endpoints use `error`, Better Auth ones `message`). */
export const TURNSTILE_REQUIRED = { code: "turnstile_required", error: "Please complete the robot check and try again." } as const;
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TIMEOUT_MS = 5_000;
/** Cloudflare documents a maximum token length of 2048 characters. */
const MAX_TOKEN = 2048;
const DUMMY_SECRET = /^\dx0{10,}[A-Z]{2}$/;

/** Widget actions, one per form (the frontend renders the widget with the same `action`). */
export type TurnstileAction =
  | "sign_in"
  | "owner_sign_in"
  | "forgot_password"
  | "signup"
  | "scan_check"
  | "page_check"
  | "vehicle_alert"
  | "page_rating";

type Siteverify = { success?: boolean; hostname?: string; action?: string; "error-codes"?: string[] };

export async function verifyTurnstile(token: unknown, opts: { ip: string; action: TurnstileAction }): Promise<boolean> {
  if (typeof token !== "string" || token.length === 0 || token.length > MAX_TOKEN) return false;
  const cfg = config();
  const body: Record<string, string> = { secret: cfg.TURNSTILE_SECRET, response: token, idempotency_key: randomUUID() };
  // remoteip is optional for siteverify. An IPv6 client's key is its /64 network, not its address, so
  // only a single IPv4 address is sent.
  if (opts.ip !== DIRECT && !opts.ip.includes("/")) body.remoteip = opts.ip;

  let data: Siteverify;
  try {
    const res = await fetch(cfg.TURNSTILE_SITEVERIFY_URL ?? SITEVERIFY, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      log.warn("turnstile siteverify answered an error status", { status: res.status });
      return false;
    }
    data = (await res.json()) as Siteverify;
  } catch (error) {
    log.warn("turnstile siteverify unavailable", { error });
    return false;
  }

  if (data.success !== true) return false;
  const relaxed = cfg.APP_ENV !== "production" && DUMMY_SECRET.test(cfg.TURNSTILE_SECRET);
  if (relaxed) return true;
  if (data.hostname !== cfg.APP_HOSTNAME) {
    log.warn("turnstile hostname mismatch", { action: opts.action });
    return false;
  }
  if (data.action !== opts.action) {
    log.warn("turnstile action mismatch", { action: opts.action });
    return false;
  }
  return true;
}
