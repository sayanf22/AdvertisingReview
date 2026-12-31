import { api } from "./api";

/**
 * Star rating block (Business and QR Menu pages).
 *
 *   sendRating(slug, body)       POST /api/reviews/{slug}: a visitor's rating (src/server/reviews/rate.ts).
 *                                4-5 stars answer {ok: true, redirect} (the shop's Google review link or
 *                                null); 1-3 stars answer {ok: true}. Errors throw ApiError (src/lib/api.ts):
 *                                400 code "turnstile_required" (render a fresh widget and retry), 404 (no
 *                                live rated page), 429 with retryAfter.
 *   fetchReviews(before?, signal) GET /api/me/reviews: the signed-in shop's ratings (src/server/reviews/report.ts).
 */

export type RatingBody = { stars: 1 | 2 | 3 | 4 | 5; message?: string; turnstileToken: string };

/** 4-5 stars carry `redirect`; 1-3 stars never do. */
export type RatingAnswer = { ok: true; redirect?: string | null };

export type StarCounts = { 1: number; 2: number; 3: number; 4: number; 5: number };

export type ReviewSummary = { total: number; average: number | null; counts: StarCounts };

export type Feedback = { id: number; stars: number; message: string | null; createdAt: string };

export type ReviewsPage = {
  /** Only on the first page (no `before`). */
  summary?: ReviewSummary;
  /** 1-3 star ratings, newest first, 20 per page. */
  feedback: Feedback[];
  /** The `before` value for the next page, or null at the end. */
  next: number | null;
};

export function sendRating(slug: string, body: RatingBody): Promise<RatingAnswer> {
  return api<RatingAnswer>(`/api/reviews/${encodeURIComponent(slug)}`, { method: "POST", body });
}

export function fetchReviews(before?: number, signal?: AbortSignal): Promise<ReviewsPage> {
  return api<ReviewsPage>(before === undefined ? "/api/me/reviews" : `/api/me/reviews?before=${before}`, { signal });
}
