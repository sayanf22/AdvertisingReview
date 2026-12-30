import { randomBytes } from "node:crypto";
import { inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { cleanupAuth } from "@/server/auth/cleanup";
import { closeDb } from "@/server/db";
import { withSystem } from "@/server/db/context";
import { pendingVerifications, rateLimits, sessions, verifications } from "@/server/db/schema";
import { makeUser } from "./rows";

/** auth.cleanup deletes only auth rows nobody can use any more (sessions, verifications, rate limits, pending). */

afterAll(closeDb);

const HOUR = 3600_000;
const ago = (ms: number) => new Date(Date.now() - ms);
const ahead = (ms: number) => new Date(Date.now() + ms);
const token = () => randomBytes(16).toString("hex");

describe("auth.cleanup", () => {
  it("deletes expired rows and keeps live ones", async () => {
    const user = await makeUser();
    const ids = await withSystem(async (tx) => {
      const s = await tx
        .insert(sessions)
        .values([
          { token: token(), userId: user.id, expiresAt: ago(HOUR) },
          { token: token(), userId: user.id, expiresAt: ahead(HOUR) },
        ])
        .returning({ id: sessions.id });
      const v = await tx
        .insert(verifications)
        .values([
          { identifier: `reset-${token()}`, value: token(), expiresAt: ago(25 * HOUR) },
          // Expired less than a day ago: kept for now.
          { identifier: `reset-${token()}`, value: token(), expiresAt: ago(HOUR) },
          { identifier: `reset-${token()}`, value: token(), expiresAt: ahead(HOUR) },
        ])
        .returning({ id: verifications.id });
      const r = await tx
        .insert(rateLimits)
        .values([
          { key: `test-${token()}`, count: 3, lastRequest: Date.now() - 25 * HOUR },
          { key: `test-${token()}`, count: 3, lastRequest: Date.now() - 60_000 },
        ])
        .returning({ id: rateLimits.id });
      const p = await tx
        .insert(pendingVerifications)
        .values([
          { tokenHash: randomBytes(32), userId: user.id, expiresAt: ago(HOUR) },
          { tokenHash: randomBytes(32), userId: user.id, expiresAt: ahead(15 * 60_000) },
        ])
        .returning({ tokenHash: pendingVerifications.tokenHash });
      return { s: s.map((x) => x.id), v: v.map((x) => x.id), r: r.map((x) => x.id), p: p.map((x) => x.tokenHash) };
    });

    const result = await cleanupAuth();
    expect(result.sessions).toBeGreaterThanOrEqual(1);
    expect(result.verifications).toBeGreaterThanOrEqual(1);
    expect(result.rateLimits).toBeGreaterThanOrEqual(1);
    expect(result.pendingVerifications).toBeGreaterThanOrEqual(1);

    const left = await withSystem(async (tx) => ({
      s: (await tx.select({ id: sessions.id }).from(sessions).where(inArray(sessions.id, ids.s))).map((x) => x.id),
      v: (await tx.select({ id: verifications.id }).from(verifications).where(inArray(verifications.id, ids.v))).map((x) => x.id),
      r: (await tx.select({ id: rateLimits.id }).from(rateLimits).where(inArray(rateLimits.id, ids.r))).map((x) => x.id),
      p: (
        await tx
          .select({ tokenHash: pendingVerifications.tokenHash })
          .from(pendingVerifications)
          .where(inArray(pendingVerifications.tokenHash, ids.p))
      ).map((x) => x.tokenHash.toString("hex")),
    }));
    expect(left.s).toEqual([ids.s[1]]);
    expect(left.v.sort()).toEqual([ids.v[1], ids.v[2]].sort());
    expect(left.r).toEqual([ids.r[1]]);
    expect(left.p).toEqual([ids.p[1]!.toString("hex")]);

    // A second run finds nothing more of these rows.
    await cleanupAuth();
    const again = await withSystem((tx) => tx.select({ id: sessions.id }).from(sessions).where(inArray(sessions.id, ids.s)));
    expect(again.map((x) => x.id)).toEqual([ids.s[1]]);
  });
});
