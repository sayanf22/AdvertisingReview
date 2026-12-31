import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { stopBoss } from "@/server/boss";
import { withSystem } from "@/server/db/context";
import { pageReviews } from "@/server/db/schema";
import { LIMITS } from "@/server/limits";
import { purgeReviews } from "@/server/reviews/purge";
import { publishedPage } from "../support/pages";

/**
 * Star rating block (Business and QR Menu pages): the page_reviews table's retention.
 */

afterAll(async () => {
  await stopBoss();
});

const DAY_MS = 24 * 3600 * 1000;
const rowsOf = (userId: string) => withSystem((tx) => tx.select().from(pageReviews).where(eq(pageReviews.userId, userId)));

describe("retention", () => {
  it(`purgeReviews() deletes ratings older than ${LIMITS.reviews.keepDays} days and keeps newer ones`, async () => {
    const page = await publishedPage("business");
    await withSystem((tx) =>
      tx.insert(pageReviews).values([
        { profileId: page.profileId, userId: page.user.id, stars: 2, message: "Old note", visitorHash: Buffer.alloc(32, 1), createdAt: new Date(Date.now() - 181 * DAY_MS) },
        { profileId: page.profileId, userId: page.user.id, stars: 5, visitorHash: Buffer.alloc(32, 2), createdAt: new Date(Date.now() - 179 * DAY_MS) },
        { profileId: page.profileId, userId: page.user.id, stars: 3, message: "Fresh note", visitorHash: Buffer.alloc(32, 3) },
      ]),
    );
    expect(await purgeReviews()).toBeGreaterThanOrEqual(1);
    const left = await rowsOf(page.user.id);
    expect(left.map((r) => r.stars).sort()).toEqual([3, 5]);
    expect(left.map((r) => r.message)).not.toContain("Old note");
  });
});
