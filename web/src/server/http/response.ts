import { log } from "../log";

/**
 * JSON response helpers for route handlers. Every API answer is `no-store` (it may carry account
 * state) and errors use one body shape: `{ error: string, code?: string, ... }`.
 */

const NO_STORE = { "Cache-Control": "no-store" };

export const GENERIC_BAD_REQUEST = "Invalid request.";
export const TOO_MANY = "Too many attempts. Please wait a moment and try again.";

export function json(body: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  for (const [key, value] of Object.entries(NO_STORE)) if (!headers.has(key)) headers.set(key, value);
  return Response.json(body, { ...init, headers });
}

/** 429 with Retry-After (whole seconds, at least 1) and a plain message. */
export function tooMany(retryAfterSec: number, message: string = TOO_MANY): Response {
  const retryAfter = Math.max(1, Math.ceil(retryAfterSec));
  return json({ error: message, retryAfter }, { status: 429, headers: { "Retry-After": String(retryAfter) } });
}

export function notFound(): Response {
  return json({ error: "Not found." }, { status: 404 });
}

export function badRequest(message: string = GENERIC_BAD_REQUEST, extra: Record<string, unknown> = {}): Response {
  return json({ error: message, ...extra }, { status: 400 });
}

/**
 * Thrown by helpers (readJson, assertSameOrigin, requireConsole...) and turned into a response by
 * `route()`. Carries the full response so the caller decides nothing more.
 */
export class HttpError extends Error {
  constructor(readonly response: Response) {
    super(`HTTP ${response.status}`);
    this.name = "HttpError";
  }
}

export const fail = {
  badRequest: (message?: string, extra?: Record<string, unknown>) => new HttpError(badRequest(message, extra)),
  forbidden: (body: Record<string, unknown> = { error: "Forbidden." }) => new HttpError(json(body, { status: 403 })),
  unauthorized: (message = "Please sign in again.") => new HttpError(json({ error: message }, { status: 401 })),
  notFound: () => new HttpError(notFound()),
  tooMany: (retryAfterSec: number, message?: string) => new HttpError(tooMany(retryAfterSec, message)),
};

type Handler<C> = (req: Request, ctx: C) => Promise<Response>;

/**
 * Wraps a route handler: HttpError becomes its response, anything else is logged (redacted) and
 * answered with a generic 500 that reveals nothing.
 */
export function route<C = unknown>(handler: Handler<C>): Handler<C> {
  return async (req, ctx) => {
    try {
      return await handler(req, ctx);
    } catch (error) {
      if (error instanceof HttpError) return error.response;
      log.error("route handler failed", { path: new URL(req.url).pathname, method: req.method, error });
      return json({ error: "Something went wrong. Please try again." }, { status: 500 });
    }
  };
}
