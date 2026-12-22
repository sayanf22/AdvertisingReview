import { like, or, eq } from "drizzle-orm";
import type { Tx } from "../db/context";
import { profiles } from "../db/schema";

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

/** The first free slug for `name` (the caller inserts it in the same transaction; a race fails on the unique index). */
export async function uniqueSlug(tx: Tx, name: string): Promise<string> {
  const base = slugify(name);
  const rows = await tx
    .select({ slug: profiles.slug })
    .from(profiles)
    .where(or(eq(profiles.slug, base), like(profiles.slug, `${base}-%`)));
  const taken = new Set(rows.map((r) => r.slug));
  let slug = base;
  for (let i = 2; taken.has(slug); i++) slug = `${base}-${i}`;
  return slug;
}
