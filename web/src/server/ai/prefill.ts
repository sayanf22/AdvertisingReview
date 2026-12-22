import { eq } from "drizzle-orm";
import { aiSources, prefill, type AiValues } from "@/lib/ai-prefill";
import { parseProfile } from "@/lib/profile-schema";
import type { LinkKind, Profile } from "@/lib/types";
import { config } from "../config";
import { withUser } from "../db/context";
import { profiles, users } from "../db/schema";
import { log } from "../log";
import { TEXT as DRAFT_TEXT } from "../profiles/drafts";
import { applyCopy, deepseekCopy } from "./deepseek";
import { extractPage, FetchRefused, safeFetchHtml } from "./safe-fetch";

/**
 * POST /api/me/ai-prefill (sec doc 6, D27). The result is a suggestion for the editor: nothing is saved
 * here, the user reviews it and saves the draft, and only Publish makes it public.
 *
 * Without DEEPSEEK_API_KEY (or when DeepSeek or the website fails) the answer is the deterministic
 * pre-fill from src/lib/ai-prefill.ts, so the feature works the same as today. The website is fetched
 * only when DeepSeek will use it.
 */

export type WebsiteStatus = "read" | "skipped" | "blocked" | "unavailable";

export type PrefillResult =
  | { kind: "ok"; profile: Profile; source: "ai" | "fallback"; website: WebsiteStatus }
  | { kind: "refused"; status: 400 | 409; error: string };

/** `yourshop.in` → `https://yourshop.in` (the editor accepts links without the scheme). */
function websiteUrl(value: string): string {
  const v = value.trim();
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `https://${v}`;
}

export async function aiPrefill(userId: string, values: AiValues, deps: { fetch?: typeof fetch } = {}): Promise<PrefillResult> {
  const loaded = await withUser(userId, async (tx) => {
    const [row] = await tx
      .select({ draft: profiles.draft, businessName: users.businessName, name: users.name })
      .from(profiles)
      .innerJoin(users, eq(users.id, profiles.userId))
      .where(eq(profiles.userId, userId));
    return row ?? null;
  });
  if (!loaded?.draft) return { kind: "refused", status: 409, error: DRAFT_TEXT.noKind };

  const businessName = loaded.businessName ?? loaded.name;
  const fallback = prefill(loaded.draft, values, businessName);
  if (!parseProfile(fallback)) return { kind: "refused", status: 400, error: DRAFT_TEXT.invalid };

  const apiKey = config().DEEPSEEK_API_KEY;
  if (!apiKey) return { kind: "ok", profile: fallback, source: "fallback", website: "skipped" };

  let website: WebsiteStatus = "skipped";
  let page: { title: string; description: string; text: string } | null = null;
  if (values.website?.trim()) {
    try {
      page = extractPage((await safeFetchHtml(websiteUrl(values.website))).html);
      website = "read";
    } catch (error) {
      website = error instanceof FetchRefused && (error.reason === "address" || error.reason === "url") ? "blocked" : "unavailable";
      log.info("ai prefill website not read", { reason: error instanceof FetchRefused ? error.reason : "error" });
    }
  }

  const links = aiSources.filter((s) => values[s.kind]?.trim()).map((s) => ({ kind: s.kind as LinkKind, value: values[s.kind]!.trim() }));
  const copy = await deepseekCopy({ apiKey, kind: loaded.draft.kind, businessName, links, page }, deps.fetch);
  if (!copy) {
    log.warn("deepseek pre-fill failed, using the deterministic pre-fill");
    return { kind: "ok", profile: fallback, source: "fallback", website };
  }
  const result = parseProfile(applyCopy(fallback, copy));
  return result ? { kind: "ok", profile: result, source: "ai", website } : { kind: "ok", profile: fallback, source: "fallback", website };
}
