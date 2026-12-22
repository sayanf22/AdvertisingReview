import { config } from "../config";
import { fail } from "./response";

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * CSRF check for every state-changing request (plan threat 11). The request must come from our own
 * origin: either `Origin` equals the APP_URL origin, or there is no Origin header and the browser
 * says `Sec-Fetch-Site: same-origin`. A present but different Origin (including "null") is refused.
 * Safe methods pass. Answers 403.
 */
export function isSameOrigin(req: Request): boolean {
  if (!MUTATING.has(req.method.toUpperCase())) return true;
  const origin = req.headers.get("origin");
  if (origin !== null) return origin === new URL(config().APP_URL).origin;
  return req.headers.get("sec-fetch-site") === "same-origin";
}

export function assertSameOrigin(req: Request): void {
  if (!isSameOrigin(req)) throw fail.forbidden({ error: "Forbidden." });
}
