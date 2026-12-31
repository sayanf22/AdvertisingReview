import { sql } from "drizzle-orm";
import { z } from "zod";
import { type Db, getDb } from "./index";

/**
 * Every database access runs in one of these four contexts (plan.md D16). Each opens one transaction
 * and first sets, transaction-locally (safe with pooled connections):
 *
 *   app.user_id  the signed-in user (withUser only)
 *   app.role     user | owner | system | public
 *
 * Row-Level Security on profiles, media, scan_events, link_events, alert_events, daily_stats,
 * deletion_requests and page_reviews shows a
 * row only when it belongs to app.user_id, or when app.role is owner or system. Callers still filter by
 * the session's user id in every query; RLS is the second wall against a missing filter (IDOR).
 *
 * The ids passed in must come from a verified server-side session, never from the request.
 */

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type AppRole = "user" | "owner" | "system" | "public";

const userId = z.uuid();

async function run<T>(role: AppRole, id: string | null, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.user_id', ${id ?? ""}, true), set_config('app.role', ${role}, true)`);
    return fn(tx);
  });
}

/** A signed-in user's request: RLS limits user-owned tables to this user's rows. */
export function withUser<T>(id: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (!userId.safeParse(id).success) return Promise.reject(new Error("withUser: invalid user id"));
  return run("user", id, fn);
}

/** An owner-console request (after requireConsole). Sees every row; owner actions also write audit_log. */
export function withOwner<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return run("owner", null, fn);
}

/** Server-internal work: worker jobs, scan counting, sign-up and sign-in steps. Sees every row. */
export function withSystem<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return run("system", null, fn);
}

/** Visitors without a session. User-owned tables show no rows; public data comes from the SECURITY
 *  DEFINER functions public_profile_by_slug, public_card_state and public_card_destination. */
export function withPublic<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return run("public", null, fn);
}
