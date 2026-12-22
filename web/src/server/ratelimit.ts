import { RateLimiterPostgres, RateLimiterRes } from "rate-limiter-flexible";
import { hmac } from "./crypto";
import { getPool } from "./db";
import type { Rule } from "./limits";

/**
 * Application rate limits (plan section 9, D12), stored in PostgreSQL (table rate_limits_app,
 * created by migration, so `tableCreated: true`). Every number comes from src/server/limits.ts.
 *
 * Keys are hashed (HMAC "rl") before they reach the table, so no raw IP address or email is stored.
 * Each limiter has a fixed name used as the key prefix; the same name always means the same rule.
 *
 * A database error is thrown, never treated as "allowed": the protected endpoint then fails closed.
 */

export type Consumed = { allowed: true; remaining: number; consumed: number } | { allowed: false; retryAfter: number; consumed: number };
export type Status = { consumed: number; remaining: number; retryAfter: number };

export interface Limiter {
  readonly name: string;
  readonly rule: Readonly<Rule>;
  /** Counts `points` events; `allowed: false` once the rule's points are exceeded. */
  consume(key: string, points?: number): Promise<Consumed>;
  /** Adds points without throwing when over the limit. */
  penalty(key: string, points?: number): Promise<Status>;
  /** Removes points (e.g. a refund). */
  reward(key: string, points?: number): Promise<void>;
  /** Current count, or null when the key has no live entry. */
  get(key: string): Promise<Status | null>;
  /** True when `points` (default: the rule's points) or more are already used. */
  isOver(key: string, points?: number): Promise<{ over: boolean; retryAfter: number }>;
  /** Blocks the key for `seconds` (consumed points set over the limit). */
  block(key: string, seconds: number): Promise<void>;
  delete(key: string): Promise<void>;
}

const NAME = /^[a-z][a-z0-9_]{0,40}$/;
const limiters = new Map<string, Limiter>();
let janitorAssigned = false;

function hashedKey(name: string, key: string) {
  return hmac("rl", name, key).toString("base64url");
}

const toStatus = (res: RateLimiterRes, points: number): Status => ({
  consumed: res.consumedPoints,
  remaining: Math.max(0, points - res.consumedPoints),
  retryAfter: Math.max(1, Math.ceil(res.msBeforeNext / 1000)),
});

/** The limiter for `name`. Created on first use (the pool is lazy, so nothing connects at import). */
export function limiter(name: string, rule: Readonly<Rule>): Limiter {
  if (!NAME.test(name)) throw new Error(`limiter: bad name ${name}`);
  const existing = limiters.get(name);
  if (existing) {
    if (existing.rule.points !== rule.points || existing.rule.duration !== rule.duration) {
      throw new Error(`limiter ${name} already exists with a different rule`);
    }
    return existing;
  }

  let store: RateLimiterPostgres | undefined;
  const clearExpired = !janitorAssigned;
  janitorAssigned = true;
  const get = () =>
    (store ??= new RateLimiterPostgres({
      storeClient: getPool(),
      storeType: "pool",
      tableName: "rate_limits_app",
      tableCreated: true,
      keyPrefix: name,
      points: rule.points,
      duration: rule.duration,
      // One limiter per process deletes expired rows of the whole table every 5 minutes.
      clearExpiredByTimeout: clearExpired,
    }));

  const created: Limiter = {
    name,
    rule,
    async consume(key, points = 1) {
      try {
        const res = await get().consume(hashedKey(name, key), points);
        return { allowed: true, remaining: res.remainingPoints, consumed: res.consumedPoints };
      } catch (error) {
        if (error instanceof RateLimiterRes) {
          return { allowed: false, retryAfter: Math.max(1, Math.ceil(error.msBeforeNext / 1000)), consumed: error.consumedPoints };
        }
        throw error;
      }
    },
    async penalty(key, points = 1) {
      return toStatus(await get().penalty(hashedKey(name, key), points), rule.points);
    },
    async reward(key, points = 1) {
      await get().reward(hashedKey(name, key), points);
    },
    async get(key) {
      const res = await get().get(hashedKey(name, key));
      return res ? toStatus(res, rule.points) : null;
    },
    async isOver(key, points = rule.points) {
      const status = await created.get(key);
      if (!status || status.consumed < points) return { over: false, retryAfter: 0 };
      return { over: true, retryAfter: status.retryAfter };
    },
    async block(key, seconds) {
      await get().block(hashedKey(name, key), seconds);
    },
    async delete(key) {
      await get().delete(hashedKey(name, key));
    },
  };
  limiters.set(name, created);
  return created;
}
