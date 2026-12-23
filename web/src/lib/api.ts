/**
 * Same-origin JSON calls from the browser to our own route handlers and Better Auth endpoints.
 * Every check happens on the server; this only shapes requests and errors for the screens.
 *
 *   api<T>(path, {method, body, headers})  → parsed JSON on 2xx, otherwise throws ApiError
 *   download(path, opts)                    → {blob, filename} for file answers (print file, CSV)
 *
 * ApiError carries the HTTP status, the server's `code` (e.g. "turnstile_required",
 * "step_up_required") and `retryAfter` (seconds, from the body or the Retry-After header).
 */

export type ApiBody = Record<string, unknown>;

const NETWORK = "We couldn't reach the server. Check your connection and try again.";
const SERVER = "Something went wrong. Please try again.";

function textOf(body: ApiBody): string | undefined {
  if (typeof body.error === "string" && body.error) return body.error;
  if (typeof body.message === "string" && body.message) return body.message;
  return undefined;
}

export class ApiError extends Error {
  readonly status: number;
  readonly body: ApiBody;

  constructor(status: number, body: ApiBody = {}) {
    super(textOf(body) ?? (status === 0 ? NETWORK : SERVER));
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }

  get code(): string | undefined {
    return typeof this.body.code === "string" ? this.body.code : undefined;
  }

  get retryAfter(): number | undefined {
    const v = this.body.retryAfter;
    return typeof v === "number" && v > 0 ? v : undefined;
  }
}

type Options = {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** Lets a save finish while the page unloads (bodies up to 64 KB). */
  keepalive?: boolean;
};

async function send(path: string, opts: Options): Promise<Response> {
  if (!path.startsWith("/") || path.startsWith("//")) throw new Error("api(): same-origin paths only");
  const headers: Record<string, string> = { accept: "application/json", ...opts.headers };
  let body: BodyInit | undefined;
  if (opts.body instanceof FormData) body = opts.body;
  else if (opts.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  try {
    return await fetch(path, {
      method: opts.method ?? (body === undefined ? "GET" : "POST"),
      headers,
      body,
      credentials: "same-origin",
      cache: "no-store",
      signal: opts.signal,
      keepalive: opts.keepalive,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError(0);
  }
}

async function errorBody(res: Response): Promise<ApiBody> {
  let body: ApiBody = {};
  if ((res.headers.get("content-type") ?? "").includes("json")) {
    try {
      const parsed: unknown = await res.json();
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed as ApiBody;
    } catch {
      /* not JSON after all */
    }
  }
  const retry = Number(res.headers.get("retry-after"));
  if (body.retryAfter === undefined && Number.isFinite(retry) && retry > 0) body = { ...body, retryAfter: retry };
  return body;
}

/** JSON request to our own server. Throws ApiError for any non-2xx answer or a network failure. */
export async function api<T = ApiBody>(path: string, opts: Options = {}): Promise<T> {
  const res = await send(path, opts);
  if (!res.ok) throw new ApiError(res.status, await errorBody(res));
  if (res.status === 204) return null as T;
  const text = await res.text();
  if (!text) return null as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError(res.status);
  }
}

/** A file answer (attachment). Errors are JSON and throw ApiError like api(). */
export async function download(path: string, opts: Options = {}): Promise<{ blob: Blob; filename: string }> {
  const res = await send(path, opts);
  if (!res.ok) throw new ApiError(res.status, await errorBody(res));
  const disposition = res.headers.get("content-disposition") ?? "";
  const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? "download";
  return { blob: await res.blob(), filename };
}

/** Saves a downloaded file in the browser. */
export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** The server's message for an error, or a fallback. */
export function errorText(error: unknown, fallback = SERVER) {
  return error instanceof ApiError ? error.message : fallback;
}
