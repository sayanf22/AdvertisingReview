import { randomInt } from "node:crypto";
import { inject } from "vitest";

/**
 * A tiny browser stand-in for API tests: same-origin `Origin` header, a cookie jar, and a chosen
 * client IP through X-Real-IP (the stack runs with TRUST_PROXY=1).
 */

export type Reply<T = Record<string, unknown>> = { status: number; body: T; headers: Headers; ms: number };

// Random start per test file: limiter state lives in the shared database for the whole run.
let ipCounter = randomInt(1, 1 << 22);
/** A fresh private address per call, so tests don't share per-IP limits. */
export function freshIp(): string {
  ipCounter++;
  // Skip a last octet of 0 instead of mapping it to 1, which handed the next caller the same address.
  if ((ipCounter & 255) === 0) ipCounter++;
  return `10.${(ipCounter >> 16) & 255}.${(ipCounter >> 8) & 255}.${ipCounter & 255}`;
}

export class Client {
  readonly cookies = new Map<string, string>();
  constructor(
    public ip: string = freshIp(),
    readonly base: string = inject("stack").baseUrl,
  ) {}

  cookieHeader() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }

  private absorb(headers: Headers) {
    for (const line of headers.getSetCookie()) {
      const [pair, ...attrs] = line.split(";");
      const eq = pair!.indexOf("=");
      const name = pair!.slice(0, eq).trim();
      const value = pair!.slice(eq + 1).trim();
      const expired = attrs.some((a) => /^\s*max-age=0\s*$/i.test(a)) || value === "";
      if (expired) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  async request<T = Record<string, unknown>>(
    method: string,
    path: string,
    opts: { body?: unknown; headers?: Record<string, string>; origin?: string | null; ip?: string } = {},
  ): Promise<Reply<T>> {
    const headers: Record<string, string> = { "x-real-ip": opts.ip ?? this.ip, ...opts.headers };
    if (opts.origin !== null) headers.origin = opts.origin ?? new URL(this.base).origin;
    if (this.cookies.size) headers.cookie = this.cookieHeader();
    let body: string | undefined;
    if (opts.body !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(opts.body);
    }
    const started = performance.now();
    const res = await fetch(`${this.base}${path}`, { method, headers, body, redirect: "manual" });
    const ms = performance.now() - started;
    this.absorb(res.headers);
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    return { status: res.status, body: parsed as T, headers: res.headers, ms };
  }

  post<T = Record<string, unknown>>(path: string, body?: unknown, opts: { headers?: Record<string, string>; origin?: string | null; ip?: string } = {}) {
    return this.request<T>("POST", path, { ...opts, body: body ?? {} });
  }

  get<T = Record<string, unknown>>(path: string, opts: { headers?: Record<string, string>; ip?: string } = {}) {
    return this.request<T>("GET", path, opts);
  }
}

/** The session cookie name in the test stack (http, so no __Secure- prefix). */
export const SESSION_COOKIE = "dtt.session_token";
export const PENDING_COOKIE = "dtt_pv";
