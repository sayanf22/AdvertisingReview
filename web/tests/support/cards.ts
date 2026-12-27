import { unzipSync, strFromU8 } from "fflate";
import { eq } from "drizzle-orm";
import { expect } from "vitest";
import { ID_LENGTH } from "@/lib/codes";
import { starterProfile } from "@/lib/profiles";
import { randomCrockford } from "@/server/crypto";
import { withSystem } from "@/server/db/context";
import { batches, profiles, qrCodes, users } from "@/server/db/schema";
import { makeOwnerAccount, totpCode, type FixtureOwner } from "./fixtures";
import { Client } from "./http";

/**
 * Card-flow helpers for the phase C API tests: cards in a given state (no card codes since FEAT-0),
 * sign-up requests, published pages, an owner signed in with password + TOTP (and step-up), and
 * print-file parsing.
 */

export const TURNSTILE = { turnstileToken: "ok" };
export const OWNER_TURNSTILE = { "x-turnstile-token": "ok" };

let creatorId: string | undefined;
async function creator() {
  if (creatorId) return creatorId;
  const [row] = await withSystem((tx) =>
    tx
      .insert(users)
      .values({ name: "Card fixture owner", email: `card-fixture-${randomCrockford(8).toLowerCase()}@example.test`, role: "owner", status: "suspended", twoFactorEnabled: true })
      .returning({ id: users.id }),
  );
  creatorId = row!.id;
  return creatorId;
}

export type FixtureCard = { id: string; publicId: string; batchId: string };

/** A card in `status` (default In stock: ready to be set up). */
export async function makeCard(
  status: (typeof qrCodes.$inferInsert)["status"] = "in_stock",
  opts: { signupsUsed?: number; accountId?: string } = {},
): Promise<FixtureCard> {
  const createdBy = await creator();
  const publicId = randomCrockford(ID_LENGTH);
  return withSystem(async (tx) => {
    const [batch] = await tx.insert(batches).values({ name: `Cards ${publicId.slice(0, 4)}`, size: 1, createdBy, status: "ready" }).returning();
    const [row] = await tx
      .insert(qrCodes)
      .values({
        publicId,
        batchId: batch!.id,
        status,
        signupsUsed: opts.signupsUsed ?? 0,
        accountId: opts.accountId ?? null,
      })
      .returning();
    return { id: row!.id, publicId, batchId: batch!.id };
  });
}

/** A profiles row for an active account's card, optionally published. */
export async function makeProfile(user: { id: string; cardId: string; businessName: string }, opts: { published?: boolean } = {}) {
  const slug = `${user.businessName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${randomCrockford(6).toLowerCase()}`;
  const page = { ...starterProfile("business", user.businessName), slug };
  const [row] = await withSystem((tx) =>
    tx
      .insert(profiles)
      .values({
        userId: user.id,
        qrId: user.cardId,
        slug,
        kind: "business",
        draft: page,
        draftUpdatedAt: new Date(),
        published: opts.published === false ? null : page,
        publishedAt: opts.published === false ? null : new Date(),
        publishedVersion: opts.published === false ? 0 : 1,
      })
      .returning(),
  );
  return row!;
}

export async function cardRow(publicId: string) {
  const [row] = await withSystem((tx) => tx.select().from(qrCodes).where(eq(qrCodes.publicId, publicId)));
  return row!;
}

export type OwnerSession = { client: Client; owner: FixtureOwner };

/** A fresh owner signed in with password + TOTP (the current time-step). */
export async function signedInOwner(): Promise<OwnerSession> {
  const owner = await makeOwnerAccount();
  const client = new Client();
  const first = await client.post("/api/auth/sign-in/email", { email: owner.email, password: owner.password }, { headers: OWNER_TURNSTILE });
  expect(first.status).toBe(200);
  const second = await client.post("/api/auth/two-factor/verify-totp", { code: await totpCode(owner.totpSecret) });
  expect(second.status).toBe(200);
  return { client, owner };
}

/** Step-up with the next time-step's code (the sign-in used the current one; a step is never accepted twice). */
export async function stepUp(session: OwnerSession, offset = 1) {
  const res = await session.client.post("/api/owner/step-up", { code: await totpCode(session.owner.totpSecret, offset) });
  expect(res.status).toBe(200);
}

/** Fetches raw bytes (print file, CSV) with the client's cookies. */
export async function download(client: Client, method: "GET" | "POST", path: string, body?: unknown) {
  const headers: Record<string, string> = { "x-real-ip": client.ip, origin: new URL(client.base).origin, cookie: client.cookieHeader() };
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`${client.base}${path}`, { method, headers, redirect: "manual", body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, headers: res.headers, bytes: new Uint8Array(await res.arrayBuffer()) };
}

export type PrintFileRow = { printedId: string; qrLink: string; nfcLink: string };

/** The files in a print-file ZIP and the parsed CSV rows. */
export function readPrintFile(zip: Uint8Array) {
  const files = unzipSync(zip);
  const names = Object.keys(files);
  const csvName = names.find((n) => n.endsWith(".csv"))!;
  const pdfName = names.find((n) => n.endsWith(".pdf"))!;
  const csv = strFromU8(files[csvName]!);
  const lines = csv.trim().split("\n");
  const cells = (line: string) => [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1]!.replace(/""/g, '"'));
  const [header, ...rest] = lines.map(cells);
  const rows: PrintFileRow[] = rest.map(([printedId, qrLink, nfcLink]) => ({ printedId: printedId!, qrLink: qrLink!, nfcLink: nfcLink! }));
  return { names, header, rows, csv, pdf: files[pdfName]! };
}

/** Polls the batch until its print file is in `state` (the worker builds it). */
export async function waitForBatch(client: Client, batchId: string, state = "ready", timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const res = await client.get<{ batch: { printFile: { state: string } } }>(`/api/owner/batches/${batchId}`);
    if (res.status === 200 && res.body.batch.printFile.state === state) return res.body.batch;
    if (Date.now() > deadline) throw new Error(`batch ${batchId} not ${state} in time (last: ${JSON.stringify(res.body)})`);
    await new Promise((r) => setTimeout(r, 300));
  }
}

export const signupBody = (email: string, extra: Record<string, unknown> = {}) => ({
  email,
  password: "harbour violet sparrow candle 77",
  ownerName: "Rakesh Mehra",
  businessName: "Mehra Sweets",
  phone: "98765 43210",
  consent: true,
  ...TURNSTILE,
  ...extra,
});

/** The sign-up request a card's /setup screen sends (POST /api/claim/signup). */
export async function sendSignup(client: Client, publicId: string, email: string, extra: Record<string, unknown> = {}) {
  return client.post<{ ok?: true; error?: string; held?: true; code?: string }>("/api/claim/signup", { publicId, ...signupBody(email, extra) });
}

/** A GET of /q or /t without following the redirect. */
export async function scan(path: string, opts: { ip?: string; ua?: string; method?: "GET" | "HEAD"; headers?: Record<string, string> } = {}) {
  const client = new Client(opts.ip);
  const headers: Record<string, string> = {
    "x-real-ip": client.ip,
    "user-agent": opts.ua ?? "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36",
    ...opts.headers,
  };
  const res = await fetch(`${client.base}${path}`, { method: opts.method ?? "GET", headers, redirect: "manual" });
  return { status: res.status, location: res.headers.get("location"), headers: res.headers, text: await res.text() };
}
