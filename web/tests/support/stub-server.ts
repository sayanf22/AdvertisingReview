import { createHash } from "node:crypto";
import http from "node:http";

/**
 * Local stand-in for Cloudflare Turnstile siteverify and the Have I Been Pwned range API, so the test
 * stack makes no network calls (plan.md section 2). The app reaches it through
 * TURNSTILE_SITEVERIFY_URL and HIBP_API_URL (accepted only outside production).
 *
 * Turnstile: any token passes except tokens starting with "fail".
 * HIBP: BREACHED_PASSWORDS are reported as breached; HIBP_DOWN_PASSWORD makes the range call fail.
 */

export const STUB_PORT = 3199;
export const STUB_URL = `http://127.0.0.1:${STUB_PORT}`;
export const TURNSTILE_PATH = "/turnstile/v0/siteverify";
export const HIBP_PATH = "/range/";

/** Passwords that pass the local rules but are "breached". */
export const BREACHED_PASSWORDS = ["purple elephant dances quietly", "monsoon kettle bicycle window"];
/** A password whose range lookup fails (fail-closed test). */
export const HIBP_DOWN_PASSWORD = "lantern orbit pebble cinnamon";

const sha1 = (text: string) => createHash("sha1").update(text, "utf8").digest("hex").toUpperCase();

function rangeBody(prefix: string): string {
  const lines: string[] = [];
  for (const password of BREACHED_PASSWORDS) {
    const digest = sha1(password);
    if (digest.startsWith(prefix)) lines.push(`${digest.slice(5)}:4242`);
  }
  // Padding lines like the real API (count 0).
  for (let i = 0; i < 5; i++) lines.push(`${createHash("sha1").update(`${prefix}${i}`).digest("hex").toUpperCase().slice(5)}:0`);
  return lines.join("\r\n");
}

export type StubServer = { url: string; calls: { turnstile: number; hibp: number }; close: () => Promise<void> };

export async function startStubServer(port = STUB_PORT): Promise<StubServer> {
  const calls = { turnstile: 0, hibp: 0 };
  const downPrefix = sha1(HIBP_DOWN_PASSWORD).slice(0, 5);

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", STUB_URL);
    if (req.method === "POST" && url.pathname === TURNSTILE_PATH) {
      let raw = "";
      req.on("data", (chunk) => (raw += chunk));
      req.on("end", () => {
        calls.turnstile++;
        let token = "";
        try {
          token = String((JSON.parse(raw) as { response?: string }).response ?? "");
        } catch {
          token = "";
        }
        const ok = token.length > 0 && !token.startsWith("fail");
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(ok ? { success: true, hostname: "example.com", action: "", "error-codes": [] } : { success: false, "error-codes": ["invalid-input-response"] }));
      });
      return;
    }
    if (req.method === "GET" && url.pathname.startsWith(HIBP_PATH)) {
      calls.hibp++;
      const prefix = url.pathname.slice(HIBP_PATH.length).toUpperCase();
      if (!/^[0-9A-F]{5}$/.test(prefix)) {
        res.writeHead(400).end();
        return;
      }
      if (prefix === downPrefix) {
        res.writeHead(503).end();
        return;
      }
      res.writeHead(200, { "content-type": "text/plain" });
      res.end(rangeBody(prefix));
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });
  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
