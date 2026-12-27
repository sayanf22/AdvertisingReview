import { spawnSync } from "node:child_process";
import { createHmac, randomInt } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { expect, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import type { StackInfo } from "../../support/stack";

/**
 * Helpers for the browser tests. Nothing here imports server code: database fixtures run in a tsx child
 * process (fixture-cli.ts), emails are read from the capture directory, and TOTP codes are computed
 * here (RFC 6238, the secret's UTF-8 bytes as the key, like Better Auth's createOTP).
 */

export const WEB_DIR = path.resolve(__dirname, "..", "..", "..");

export function stack(): StackInfo {
  const raw = process.env.DTT_E2E_STACK;
  if (!raw) throw new Error("DTT_E2E_STACK is not set: run the tests with `npm run test:e2e`");
  return JSON.parse(raw) as StackInfo;
}

/* ---------- fixtures ---------- */

export type OwnerFixture = { id: string; email: string; password: string; totpSecret: string };
export type UserFixture = { id: string; email: string; password: string; name: string; businessName: string; publicId: string };

export function fixture<T>(...args: string[]): T {
  const res = spawnSync(process.execPath, ["--import", "tsx", path.join("tests", "e2e", "support", "fixture-cli.ts"), ...args], {
    cwd: WEB_DIR,
    env: { ...process.env, ...stack().env },
    encoding: "utf8",
    windowsHide: true,
  });
  if (res.status !== 0) throw new Error(`fixture ${args.join(" ")} failed:\n${res.stderr}`);
  const line = res.stdout.trim().split("\n").filter(Boolean).pop() ?? "";
  return JSON.parse(line) as T;
}

/* ---------- TOTP ---------- */

const STEP_MS = 30_000;

function hotp(secret: string, step: number) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha1", Buffer.from(secret, "utf8")).update(counter).digest();
  const o = h[h.length - 1]! & 15;
  const n = ((h[o]! & 0x7f) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!;
  return String(n % 1_000_000).padStart(6, "0");
}

/**
 * The server never accepts the same time-step twice for an owner, and accepts one step either side of
 * now. This hands out increasing steps and waits when it is ahead of the clock.
 */
export class Authenticator {
  private last = -1;
  constructor(private readonly secret: string) {}

  async next(): Promise<string> {
    for (;;) {
      const now = Math.floor(Date.now() / STEP_MS);
      const step = Math.max(this.last + 1, now);
      if (step <= now + 1) {
        this.last = step;
        return hotp(this.secret, step);
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

/* ---------- mail ---------- */

export type Mail = { id: string; kind: string; to: string; subject: string; text: string; html: string; at: string };

export function readMail(): Mail[] {
  const file = path.join(stack().mailDir, "emails.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Mail);
}

export async function waitForMail(to: string, kind: string, opts: { after?: number; timeoutMs?: number } = {}): Promise<Mail> {
  const deadline = Date.now() + (opts.timeoutMs ?? 30_000);
  for (;;) {
    const hit = readMail().filter((m) => m.to === to.toLowerCase() && m.kind === kind && Date.parse(m.at) >= (opts.after ?? 0));
    if (hit.length) return hit[hit.length - 1]!;
    if (Date.now() > deadline) throw new Error(`no ${kind} email for ${to}`);
    await new Promise((r) => setTimeout(r, 300));
  }
}

/* ---------- browser contexts ---------- */

let ipCounter = randomInt(1, 1 << 20);
/** A fresh client address (the stack trusts X-Real-IP), so contexts don't share per-network limits. */
export function freshIp() {
  ipCounter++;
  // Skip a last octet of 0 instead of mapping it to 1, which handed the next context the same address.
  if ((ipCounter & 255) === 0) ipCounter++;
  return `10.${200 + ((ipCounter >> 16) & 31)}.${(ipCounter >> 8) & 255}.${ipCounter & 255}`;
}

/**
 * Stand-in for Cloudflare's widget script (no network in tests): renders nothing and hands out a token
 * after render and after every reset. The server checks the token against the local siteverify stub.
 */
const FAKE_TURNSTILE = `(() => {
  const widgets = new Map();
  let n = 0;
  const issue = (id) => setTimeout(() => { const w = widgets.get(id); if (w && w.callback) w.callback("e2e-" + Math.random().toString(36).slice(2)); }, 40);
  window.turnstile = {
    render(el, opts) { const id = "w" + (++n); widgets.set(id, opts); el.setAttribute("data-e2e-widget", opts.action || ""); issue(id); return id; },
    reset(id) { issue(id); },
    remove(id) { widgets.delete(id); },
  };
})();`;

export type Ctx = { context: BrowserContext; page: Page; cspErrors: string[] };

/**
 * A browser context with its own client address (or `ip`, to put several on one network), the fake
 * widget, and CSP violations collected.
 */
export async function newContext(browser: Browser, ip = freshIp(), options: BrowserContextOptions = {}): Promise<Ctx> {
  const context = await browser.newContext({ ...options, extraHTTPHeaders: { "x-real-ip": ip }, acceptDownloads: true });
  await context.route("https://challenges.cloudflare.com/**", (route) =>
    route.request().url().includes("/turnstile/v0/api.js")
      ? route.fulfill({ status: 200, contentType: "application/javascript", body: FAKE_TURNSTILE })
      : route.abort(),
  );
  const page = await context.newPage();
  const cspErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && /Content Security Policy/i.test(msg.text())) cspErrors.push(msg.text());
  });
  return { context, page, cspErrors };
}

/* ---------- screens ---------- */

/** Fills a 6-box code input (the first box accepts a pasted code). */
export async function fillCode(page: Page, label: string, code: string) {
  await page.getByLabel(`${label} digit 1`).fill(code);
}

export async function ownerSignIn(page: Page, owner: OwnerFixture, auth: Authenticator) {
  await page.goto("/ar-hq/login");
  await page.getByLabel("Email", { exact: true }).fill(owner.email);
  await page.getByLabel("Password", { exact: true }).fill(owner.password);
  await expect(page.getByRole("button", { name: "Continue" })).toBeEnabled();
  await page.getByRole("button", { name: "Continue" }).click();
  await fillCode(page, "Authenticator code", await auth.next());
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
}

/** If the step-up prompt opens, enters a fresh authenticator code. */
export async function stepUpIfAsked(page: Page, auth: Authenticator, waitMs = 3_000) {
  const dialog = page.getByRole("dialog", { name: "Confirm it's you" });
  try {
    await dialog.waitFor({ state: "visible", timeout: waitMs });
  } catch {
    return false;
  }
  await fillCode(page, "Authenticator code", await auth.next());
  await dialog.getByRole("button", { name: "Confirm" }).click();
  await expect(dialog).toBeHidden();
  return true;
}

export async function userSignIn(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** Rows of the CSV inside the one-time print file (Printed ID, QR link, NFC link, Card code). */
export function readPrintFile(zipPath: string) {
  const files = unzipSync(new Uint8Array(readFileSync(zipPath)));
  const names = Object.keys(files);
  const csv = strFromU8(files[names.find((n) => n.endsWith(".csv"))!]!);
  const cells = (line: string) => [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1]!.replace(/""/g, '"'));
  const [header, ...rows] = csv.trim().split("\n").map(cells);
  return { names, header, cards: rows.map(([printedId, qrLink, , code]) => ({ printedId: printedId!, publicId: qrLink!.split("/q/")[1]!, code: code! })) };
}

/** A small solid-colour PNG (RGB, 8 bit), for upload tests. */
export function makePng(size = 16): Buffer {
  const row = size * 3 + 1;
  const raw = Buffer.alloc(row * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) raw.set([200, 80, 40], y * row + 1 + x * 3);
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

export const uniqueEmail = (tag: string) => `${tag}-${Date.now().toString(36)}${randomInt(1000, 9999)}@example.test`;
