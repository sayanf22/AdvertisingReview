import { and, desc, eq, lt, lte, sql } from "drizzle-orm";
import type { ReviewsPage } from "@/lib/reviews";
import { withUser } from "../db/context";
import { pageReviews } from "../db/schema";
import { LIMITS } from "../limits";

/**
 * GET /api/me/reviews: the signed-in shop's star ratings (src/lib/reviews.ts `ReviewsPage`). The first
 * page carries the summary (count per star value and the average); every page carries up to 20 of the
 * 1-3 star ratings with their notes, newest first, and `next` (the `before` value for the next page,
 * or null at the end). Reads in the user's own context, so RLS limits the rows to this shop as well as
 * the filter. Ratings older than 180 days are deleted by the events.purge job.
 */
export async function reviewsFor(userId: string, before?: number): Promise<ReviewsPage> {
  const size = LIMITS.reviews.pageSize;
  return withUser(userId, async (tx) => {
    const rows = await tx
      .select({ id: pageReviews.id, stars: pageReviews.stars, message: pageReviews.message, createdAt: pageReviews.createdAt })
      .from(pageReviews)
      .where(and(eq(pageReviews.userId, userId), lte(pageReviews.stars, 3), before === undefined ? undefined : lt(pageReviews.id, before)))
      .orderBy(desc(pageReviews.id))
      .limit(size + 1);
    const items = rows.slice(0, size);
    const page: ReviewsPage = {
      feedback: items.map((r) => ({ id: r.id, stars: r.stars, message: r.message, createdAt: r.createdAt.toISOString() })),
      next: rows.length > size ? items[items.length - 1]!.id : null,
    };
    if (before !== undefined) return page;
    const counts = await tx
      .select({ stars: pageReviews.stars, n: sql<number>`count(*)::int` })
      .from(pageReviews)
      .where(eq(pageReviews.userId, userId))
      .groupBy(pageReviews.stars);
    const byStar = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    for (const c of counts) if (c.stars >= 1 && c.stars <= 5) byStar[c.stars as 1 | 2 | 3 | 4 | 5] = Number(c.n);
    const total = Object.values(byStar).reduce((a, b) => a + b, 0);
    const sum = Object.entries(byStar).reduce((a, [star, n]) => a + Number(star) * n, 0);
    return { summary: { total, average: total ? Math.round((sum / total) * 100) / 100 : null, counts: byStar }, ...page };
  });
}
