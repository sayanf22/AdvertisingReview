import { readFileSync } from "node:fs";
import { expect, inject } from "vitest";
import { randomCrockford } from "@/server/crypto";
import { withSystem } from "@/server/db/context";
import { profiles } from "@/server/db/schema";
import type { Profile, ProfileKind } from "@/lib/types";
import { makeUserAccount, type FixtureUser } from "./fixtures";
import { Client, freshIp } from "./http";

/**
 * Phase D helpers: an activated user with the profile row the owner's approval creates (slug, no type,
 * no draft), signed in through the real sign-in endpoint; onboarding and publishing through the API.
 */

export const BROWSER_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
export const WHATSAPP_UA = "WhatsApp/2.23.20.0 A";

export type ProfileState = { draft: Profile | null; publishedAt: string | null; hasUnpublishedChanges: boolean; slug: string };

export type PageUser = { user: FixtureUser; client: Client; slug: string; profileId: string };

export async function pageUser(): Promise<PageUser> {
  const user = await makeUserAccount("active");
  const slug = `mehra-sweets-${randomCrockford(6).toLowerCase()}`;
  const [row] = await withSystem((tx) => tx.insert(profiles).values({ userId: user.id, qrId: user.cardId, slug }).returning({ id: profiles.id }));
  const client = new Client();
  const signIn = await client.post("/api/auth/sign-in/account", { email: user.email, password: user.password });
  expect(signIn.status).toBe(200);
  return { user, client, slug, profileId: row!.id };
}

/** Onboarding through the API; returns the first draft. */
export async function onboard(page: PageUser, kind: ProfileKind = "business", presetId?: string): Promise<Profile> {
  const res = await page.client.post<ProfileState>("/api/me/onboarding", { kind, ...(presetId ? { presetId } : {}) });
  expect(res.status).toBe(200);
  return res.body.draft!;
}

/** The answer of PUT /api/me/profile: the save state only, no draft. */
export type ProfileSaveState = Omit<ProfileState, "draft">;

export async function saveDraft(page: PageUser, draft: Profile) {
  return page.client.request<ProfileSaveState & { error?: string }>("PUT", "/api/me/profile", { body: { draft } });
}

export async function publish(page: PageUser) {
  return page.client.post<{ ok?: true; slug?: string; publishedVersion?: number; error?: string }>("/api/me/publish");
}

/** A page with a type, the given changes saved and published. */
export async function publishedPage(kind: ProfileKind = "business", patch: Partial<Profile> = {}): Promise<PageUser & { draft: Profile }> {
  const page = await pageUser();
  const draft = { ...(await onboard(page, kind)), ...patch };
  expect((await saveDraft(page, draft)).status).toBe(200);
  expect((await publish(page)).status).toBe(200);
  return { ...page, draft };
}

/**
 * GET /p/{slug} as a visitor: status and HTML (from the stack's server unless `base` is given). Each
 * visit comes from a fresh network unless `ip` is given, so one test's unknown addresses never reach
 * the per-network unknown-address limit of another. `cookie` is sent as the Cookie header.
 */
export async function visit(slug: string, base = inject("stack").baseUrl, ip = freshIp(), cookie?: string) {
  const headers: Record<string, string> = { "user-agent": BROWSER_UA, "x-real-ip": ip, ...(cookie ? { cookie } : {}) };
  const res = await fetch(`${base}/p/${slug}`, { headers, redirect: "manual" });
  return { status: res.status, html: await res.text(), headers: res.headers };
}

/** Polls /p/{slug} until the HTML contains `text`; returns the milliseconds it took. */
export async function waitForPage(slug: string, text: string, timeoutMs = 5_000): Promise<number> {
  const started = Date.now();
  for (;;) {
    const { html } = await visit(slug);
    if (html.includes(text)) return Date.now() - started;
    if (Date.now() - started > timeoutMs) throw new Error(`/p/${slug} did not show "${text}" within ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

/** Multipart upload to /api/me/media with the client's session. */
export async function upload(client: Client, file: Uint8Array, opts: { kind?: string; name?: string; type?: string; extra?: Record<string, string>; origin?: string } = {}) {
  const form = new FormData();
  if (opts.kind !== "") form.append("kind", opts.kind ?? "logo");
  form.append("file", new Blob([new Uint8Array(file)], { type: opts.type ?? "image/png" }), opts.name ?? "photo.png");
  for (const [k, v] of Object.entries(opts.extra ?? {})) form.append(k, v);
  const res = await fetch(`${client.base}/api/me/media`, {
    method: "POST",
    headers: { "x-real-ip": client.ip, origin: opts.origin ?? new URL(client.base).origin, cookie: client.cookieHeader() },
    body: form,
  });
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    body = { text };
  }
  return { status: res.status, body: body as { id?: string; url?: string; width?: number; height?: number; bytes?: number; kind?: string; error?: string } };
}

/** The server log so far (to check nothing secret was logged). */
export const serverLog = () => readFileSync(inject("stack").serverLog, "utf8");
