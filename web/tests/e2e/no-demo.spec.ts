import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { WEB_DIR } from "./support/helpers";

/**
 * The production build has no demo-only behaviour (plan.md E7): no demo accounts or password, no demo
 * authenticator code, no "Demo:" hints with codes or links, in the browser bundles or the pages'
 * server HTML. And every page carries a nonce-based Content Security Policy (D11).
 */

const FORBIDDEN = ["Demo:", "demo password 2026", "246810", "@demo.in"];
const PAGES = ["/", "/login", "/forgot-password", "/reset-password", "/templates", "/setup/0123456789AB", "/ar-hq/login", "/ar-hq/forgot-password", "/ar-hq/reset-password"];

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
}

test("the browser bundles contain no demo accounts, codes or hints", () => {
  const files = filesUnder(path.join(WEB_DIR, ".next", "static")).filter((f) => /\.(js|css|html|json|txt)$/.test(f));
  expect(files.length).toBeGreaterThan(10);
  const hits: string[] = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const s of FORBIDDEN) if (text.includes(s)) hits.push(`${path.relative(WEB_DIR, file)}: ${s}`);
    if (/localStorage/.test(text) && /ar-(accounts|draft|published|admin|code-state|print-used|qr-guard)/.test(text)) hits.push(`${path.relative(WEB_DIR, file)}: demo storage keys`);
  }
  expect(hits).toEqual([]);
});

test("page HTML has no demo hints, and every page has a nonce CSP", async ({ request }) => {
  for (const page of PAGES) {
    const res = await request.get(page, { maxRedirects: 0 });
    expect(res.status(), page).toBeLessThan(500);
    const html = await res.text();
    for (const s of FORBIDDEN) expect(html, `${page} contains ${s}`).not.toContain(s);

    const csp = res.headers()["content-security-policy"] ?? "";
    const nonce = /'nonce-([A-Za-z0-9+/=]+)'/.exec(csp)?.[1];
    expect(nonce, `${page} CSP`).toBeTruthy();
    expect(csp).toContain("'strict-dynamic'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).not.toContain("'unsafe-eval'");
    // Every script tag Next.js renders carries this request's nonce.
    const scripts = [...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
    expect(scripts.length, page).toBeGreaterThan(0);
    for (const tag of scripts) expect(tag, page).toContain(`nonce="${nonce}"`);
  }
});

test("a fresh nonce for every request", async ({ request }) => {
  const nonceOf = async () => /'nonce-([^']+)'/.exec((await request.get("/login")).headers()["content-security-policy"] ?? "")?.[1];
  const [a, b] = [await nonceOf(), await nonceOf()];
  expect(a).toBeTruthy();
  expect(a).not.toBe(b);
});
