import { eq, sql } from "drizzle-orm";
import { mediaIds, parseProfile } from "@/lib/profile-schema";
import { newPage } from "@/lib/profiles";
import { applyPreset, getPreset, presetsFor } from "@/lib/templates";
import type { MenuMode, Profile, ProfileKind } from "@/lib/types";
import { type Tx, withUser } from "../db/context";
import { profiles, users } from "../db/schema";
import { log } from "../log";
import { FOREIGN_MEDIA, foreignMedia } from "../media/refs";

/**
 * The signed-in user's page (plan section 11.1, plan.md D2). The editor changes only `draft`; visitors
 * never see it. Every function takes the user id from the verified session and runs in `withUser`, so
 * Row-Level Security limits the rows to that user as well.
 */

export type ProfileRow = typeof profiles.$inferSelect;

/** GET /api/me/profile and the answer of onboarding and reset-kind (the editor needs the new draft there). */
export type ProfileState = {
  draft: Profile | null;
  publishedAt: string | null;
  hasUnpublishedChanges: boolean;
  slug: string;
};

export const TEXT = {
  noKind: "Pick a page type first.",
  kindSet: "Your page type is already set.",
  kindMismatch: "This page type doesn't match your account. Reload the editor.",
  invalid: "Some of this page can't be saved. Check the fields and try again.",
  wrongPreset: "Pick one of the templates for this page type.",
} as const;

/**
 * Section 11.1: there are unpublished changes when nothing is published yet, or when the draft was
 * saved after the last publish. A save that changes nothing keeps draft_updated_at (drafts.ts), and a
 * draft equal to the published version never counts as a change.
 */
export function stateOf(row: Pick<ProfileRow, "draft" | "draftUpdatedAt" | "published" | "publishedAt" | "slug">): ProfileState {
  const changed =
    row.publishedAt === null ||
    (row.draft !== null &&
      row.draftUpdatedAt !== null &&
      row.draftUpdatedAt > row.publishedAt &&
      JSON.stringify(row.draft) !== JSON.stringify(row.published));
  return {
    draft: row.draft ?? null,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    hasUnpublishedChanges: changed,
    slug: row.slug,
  };
}

/** The answer of PUT /api/me/profile (review #4): the editor already has the draft it sent. */
export type ProfileSaveState = { publishedAt: string | null; hasUnpublishedChanges: boolean; slug: string };

/** This user's profile row without the page JSON (draft, published), locked for the transaction. */
async function lockOwnProfileMeta(tx: Tx, userId: string) {
  const [row] = await tx
    .select({ id: profiles.id, kind: profiles.kind, slug: profiles.slug })
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .for("update");
  return row ?? null;
}

/** This user's profile row, locked for the transaction. */
export async function lockOwnProfile(tx: Tx, userId: string): Promise<ProfileRow | null> {
  const [row] = await tx.select().from(profiles).where(eq(profiles.userId, userId)).for("update");
  return row ?? null;
}

export async function getProfileState(userId: string): Promise<ProfileState | null> {
  return withUser(userId, async (tx) => {
    const [row] = await tx.select().from(profiles).where(eq(profiles.userId, userId));
    return row ? stateOf(row) : null;
  });
}

export type ChangeResult = { kind: "ok"; state: ProfileState } | { kind: "not_found" } | { kind: "refused"; status: 400 | 409; error: string };

export type SaveResult = { kind: "ok"; state: ProfileSaveState } | { kind: "not_found" } | { kind: "refused"; status: 400 | 409; error: string };

/**
 * PUT /api/me/profile: validate, check image ownership, store as the draft (slug from the server).
 * Neither reads nor returns the page JSON: the answer is only the save state (review #4).
 */
export async function saveDraft(userId: string, input: unknown): Promise<SaveResult> {
  const parsed = parseProfile(input);
  if (!parsed) return { kind: "refused", status: 400, error: TEXT.invalid };
  return withUser(userId, async (tx): Promise<SaveResult> => {
    const row = await lockOwnProfileMeta(tx, userId);
    if (!row) return { kind: "not_found" };
    if (!row.kind) return { kind: "refused", status: 409, error: TEXT.noKind };
    if (parsed.kind !== row.kind) return { kind: "refused", status: 400, error: TEXT.kindMismatch };
    if ((await foreignMedia(tx, userId, mediaIds(parsed))).length) return { kind: "refused", status: 400, error: FOREIGN_MEDIA };

    const draft: Profile = { ...parsed, slug: row.slug };
    const value = JSON.stringify(draft);
    const [saved] = await tx
      .update(profiles)
      .set({
        draft,
        // Only a real change moves the timestamp, so saving the same page twice is not "unpublished changes".
        draftUpdatedAt: sql`case when ${profiles.draft} is distinct from ${value}::jsonb then now() else ${profiles.draftUpdatedAt} end`,
      })
      .where(eq(profiles.id, row.id))
      .returning({
        publishedAt: profiles.publishedAt,
        slug: profiles.slug,
        // stateOf's rule, in SQL on the saved row, so the JSON never leaves the database.
        changed: sql<boolean>`case when ${profiles.publishedAt} is null then true when ${profiles.draftUpdatedAt} is null or ${profiles.draftUpdatedAt} <= ${profiles.publishedAt} then false else ${profiles.draft} is distinct from ${profiles.published} end`,
      });
    return {
      kind: "ok",
      state: { publishedAt: saved!.publishedAt?.toISOString() ?? null, hasUnpublishedChanges: saved!.changed, slug: saved!.slug },
    };
  });
}

/**
 * The first draft for a page type: the shared starter page with the chosen template (onboarding).
 * Gaadi Hatao pages start with the account's name and phone as the owner details shown on the page.
 */
export function firstDraft(
  kind: ProfileKind,
  businessName: string,
  menuMode: MenuMode,
  presetId: string | undefined,
  slug: string,
  owner: { name?: string; phone?: string | null } = {},
): Profile | null {
  const preset = presetId ? getPreset(presetId) : presetsFor(kind)[0];
  if (!preset || preset.kind !== kind) return null;
  const page = applyPreset(newPage(kind, businessName, kind === "menu" ? menuMode : "pages", owner), preset);
  // JSON round trip: drops undefined fields exactly like the stored jsonb will.
  return JSON.parse(JSON.stringify({ ...page, slug })) as Profile;
}

/** POST /api/me/onboarding: only while no page type is chosen. */
export async function startPage(userId: string, input: { kind: ProfileKind; menuMode?: MenuMode; presetId?: string }): Promise<ChangeResult> {
  return withUser(userId, async (tx): Promise<ChangeResult> => {
    const [user] = await tx
      .select({ kind: users.kind, businessName: users.businessName, name: users.name, phone: users.phone })
      .from(users)
      .where(eq(users.id, userId))
      .for("update");
    const row = await lockOwnProfile(tx, userId);
    if (!user || !row) return { kind: "not_found" };
    if (user.kind || row.kind) return { kind: "refused", status: 409, error: TEXT.kindSet };

    const owner = { name: user.name, phone: user.phone };
    const draft = firstDraft(input.kind, user.businessName ?? user.name, input.menuMode ?? "pages", input.presetId, row.slug, owner);
    if (!draft) return { kind: "refused", status: 400, error: TEXT.wrongPreset };
    if (!parseProfile(draft)) {
      // The starter pages are tested to validate (tests/unit/profile-schema.test.ts); this is a bug.
      log.error("starter page failed validation", { kind: input.kind, preset: input.presetId });
      return { kind: "refused", status: 400, error: TEXT.invalid };
    }
    await tx.update(users).set({ kind: input.kind }).where(eq(users.id, userId));
    const [saved] = await tx
      .update(profiles)
      .set({ kind: input.kind, draft, draftUpdatedAt: sql`now()` })
      .where(eq(profiles.id, row.id))
      .returning();
    return { kind: "ok", state: stateOf(saved!) };
  });
}

/**
 * POST /api/me/reset-kind {confirm: true} (sec doc 6b): clears the page type and the draft, so the
 * dashboard sends the user back to the type picker. The published page stays live until the next publish.
 */
export async function resetKind(userId: string): Promise<ChangeResult> {
  return withUser(userId, async (tx): Promise<ChangeResult> => {
    const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
    const row = await lockOwnProfile(tx, userId);
    if (!user || !row) return { kind: "not_found" };
    await tx.update(users).set({ kind: null }).where(eq(users.id, userId));
    const [saved] = await tx
      .update(profiles)
      .set({ kind: null, draft: null, draftUpdatedAt: sql`now()` })
      .where(eq(profiles.id, row.id))
      .returning();
    return { kind: "ok", state: stateOf(saved!) };
  });
}
