import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { inject } from "vitest";

/** Emails written by the capture transport (one JSON line per message in emails.jsonl). */

export type CapturedEmail = {
  id: string;
  kind: string;
  to: string;
  from: string;
  subject: string;
  text: string;
  html: string;
  at: string;
};

export function readMail(): CapturedEmail[] {
  const file = path.join(inject("stack").mailDir, "emails.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as CapturedEmail);
}

export const mailFor = (to: string, kind?: string) => readMail().filter((m) => m.to === to.toLowerCase() && (!kind || m.kind === kind));

/** Waits until an email for `to` (and `kind`) arrives; the worker polls every second. */
export async function waitForMail(to: string, kind: string, opts: { timeoutMs?: number; after?: number } = {}): Promise<CapturedEmail> {
  const deadline = Date.now() + (opts.timeoutMs ?? 20_000);
  const after = opts.after ?? 0;
  while (Date.now() < deadline) {
    const found = mailFor(to, kind).filter((m) => Date.parse(m.at) >= after);
    if (found.length) return found[found.length - 1]!;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`no ${kind} email for ${to} within ${opts.timeoutMs ?? 20_000} ms`);
}

/** Asserts no email of this kind arrives for `to` within `ms` (after `after`). */
export async function expectNoMail(to: string, kind: string, ms = 4_000, after = 0) {
  await new Promise((r) => setTimeout(r, ms));
  const found = mailFor(to, kind).filter((m) => Date.parse(m.at) >= after);
  if (found.length) throw new Error(`unexpected ${kind} email for ${to}`);
}
