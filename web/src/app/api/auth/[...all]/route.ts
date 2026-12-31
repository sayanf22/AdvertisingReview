import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/server/auth/auth";
import { isSameOrigin } from "@/server/http/origin";
import { json } from "@/server/http/response";

/**
 * Better Auth endpoints under /api/auth/* (plan section 12): console sign-in (email + password, or a passkey),
 * the cardAuth user endpoints, password reset/change, sessions. Every POST must come from our own
 * origin (CSRF, threat 11), and bodies are capped before Better Auth reads them.
 */

const MAX_BODY_BYTES = 64 * 1024;

async function handle(req: Request): Promise<Response> {
  if (!isSameOrigin(req)) return json({ error: "Forbidden." }, { status: 403 });
  const length = Number(req.headers.get("content-length") ?? "0");
  if (!Number.isFinite(length) || length > MAX_BODY_BYTES) return json({ error: "Invalid request." }, { status: 413 });
  const res = await getAuth().handler(req);
  try {
    res.headers.set("Cache-Control", "no-store");
  } catch {
    // Redirect responses have immutable headers; they carry no account data.
  }
  return res;
}

export const { GET, POST } = toNextJsHandler(handle);
