import { eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { closeDb } from "@/server/db";
import { withOwner, withSystem } from "@/server/db/context";
import { retiredSlugs } from "@/server/db/schema";
import { retireSlug, slugHash } from "@/server/profiles/slug";
import { expectPgError } from "./rows";

/** An erased shop's page address stays reserved for good (migration 0010): dtt_app adds and reads, never changes. */

afterAll(closeDb);

describe("retired_slugs", () => {
  it("dtt_app can add and read a retired address, adding it twice is a no-op", async () => {
    const slug = `erased-shop-${crypto.randomUUID()}`;
    await withSystem((tx) => retireSlug(tx, slug));
    await withSystem((tx) => retireSlug(tx, slug));
    const rows = await withOwner((tx) => tx.select().from(retiredSlugs).where(eq(retiredSlugs.slugHash, slugHash(slug))));
    expect(rows).toHaveLength(1);
  });

  it("dtt_app cannot UPDATE, DELETE or TRUNCATE retired_slugs", async () => {
    const slug = `erased-shop-${crypto.randomUUID()}`;
    await withSystem((tx) => retireSlug(tx, slug));
    const hash = slugHash(slug);
    for (const run of [withOwner, withSystem]) {
      await expectPgError(
        run((tx) => tx.update(retiredSlugs).set({ slugHash: slugHash(`${slug}-x`) }).where(eq(retiredSlugs.slugHash, hash))),
        { code: "42501", message: /permission denied for table retired_slugs/ },
      );
      await expectPgError(
        run((tx) => tx.delete(retiredSlugs).where(eq(retiredSlugs.slugHash, hash))),
        { code: "42501", message: /permission denied for table retired_slugs/ },
      );
      await expectPgError(run((tx) => tx.execute(sql`truncate retired_slugs`)), { code: "42501" });
    }
    const rows = await withSystem((tx) => tx.select().from(retiredSlugs).where(eq(retiredSlugs.slugHash, hash)));
    expect(rows).toHaveLength(1);
  });
});
