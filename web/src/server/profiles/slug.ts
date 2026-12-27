import { like, or, eq } from "drizzle-orm";
import { hmac } from "../crypto";
import type { Tx } from "../db/context";
import { profiles, retiredSlugs } from "../db/schema";

/**
 * Page addresses (/p/{slug}), assigned on the server at approval (plan section 11.1). Same rules as the
 * demo's `slugify` / `ensureSlug` in src/lib/draft.ts: NFKD, lowercase, every run of other characters
 * becomes "-", trimmed, at most 40 characters, "page" when nothing is left; taken slugs get -2, -3, …
 */

export function slugify(text: string): string {
  return (
    text
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "page"
  );
}

export const slugHash = (slug: string) => hmac("slug", slug);

/** Keeps an erased shop's address out of use for good (only its keyed hash is stored). */
export async function retireSlug(tx: Tx, slug: string): Promise<void> {
  await tx.insert(retiredSlugs).values({ slugHash: slugHash(slug) }).onConflictDoNothing();
}

/**
 * The first free slug for `name`: not used by a page and not an erased shop's old address (the caller
 * inserts it in the same transaction; a race fails on the unique index).
 */
export async function uniqueSlug(tx: Tx, name: string): Promise<string> {
  const base = slugify(name);
  const rows = await tx
    .select({ slug: profiles.slug })
    .from(profiles)
    .where(or(eq(profiles.slug, base), like(profiles.slug, `${base}-%`)));
  const taken = new Set(rows.map((r) => r.slug));
  for (let i = 1; ; i++) {
    const slug = i === 1 ? base : `${base}-${i}`;
    if (taken.has(slug)) continue;
    const [retired] = await tx.select({ at: retiredSlugs.retiredAt }).from(retiredSlugs).where(eq(retiredSlugs.slugHash, slugHash(slug)));
    if (!retired) return slug;
  }
}
