import { sql } from "drizzle-orm";
import { withSystem } from "../db/context";
import { LIMITS } from "../limits";

/**
 * Deletes star ratings and feedback notes older than LIMITS.reviews.keepDays (180 days). Runs in the daily
 * events.purge worker job. Returns the number of rows deleted.
 */
export async function purgeReviews(): Promise<number> {
  const age = `${LIMITS.reviews.keepDays} days`;
  const res = await withSystem((tx) => tx.execute(sql`delete from page_reviews where created_at < now() - ${age}::interval`));
  return res.rowCount ?? 0;
}
