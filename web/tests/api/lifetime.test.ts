import { eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, inject, it } from "vitest";
import { purgeEvents, rollupAnalytics, rotateSalts } from "@/server/analytics/jobs";
import { stopBoss } from "@/server/boss";
import { cleanupClaimTickets, cleanupPrintFiles } from "@/server/cards/batches";
import { withSystem } from "@/server/db/context";
import { profiles, qrCodes, users } from "@/server/db/schema";
import { cardRow, makeCard, makeProfile, scan } from "../support/cards";
import { makeUserAccount } from "../support/fixtures";

/**
 * A printed card works for life (brief item 3): nothing in the app or the worker expires an active
 * card, its account or its page. Dates are moved 10 years back and the hourly and daily jobs are run;
 * the card still opens the same page, and an unpublished card still shows "Coming soon".
 */

afterAll(async () => {
  await stopBoss();
});

const appUrl = () => inject("stack").baseUrl;
const TEN_YEARS_AGO = sql`now() - interval '10 years'`;

async function ageAccount(userId: string, cardIds: string[], profileId: string) {
  await withSystem(async (tx) => {
    for (const id of cardIds) await tx.update(qrCodes).set({ createdAt: TEN_YEARS_AGO, soldAt: TEN_YEARS_AGO }).where(eq(qrCodes.id, id));
    await tx.update(users).set({ createdAt: TEN_YEARS_AGO, approvedAt: TEN_YEARS_AGO, activatedAt: TEN_YEARS_AGO }).where(eq(users.id, userId));
    await tx.update(profiles).set({ createdAt: TEN_YEARS_AGO, publishedAt: TEN_YEARS_AGO, draftUpdatedAt: TEN_YEARS_AGO }).where(eq(profiles.id, profileId));
  });
}

async function setupPage(publicId: string) {
  const res = await fetch(`${appUrl()}/setup/${publicId}`, { redirect: "manual", headers: { "x-real-ip": "203.0.113.77" } });
  return { status: res.status, html: await res.text() };
}

async function runJobs() {
  await cleanupPrintFiles();
  await cleanupClaimTickets();
  await rollupAnalytics();
  await purgeEvents();
  await rotateSalts();
}

describe("cards work for life", () => {
  it("a card set up 10 years ago still opens its page, after every clean-up and analytics job", async () => {
    const live = await makeUserAccount("active");
    const second = await makeCard("active", { accountId: live.id });
    const profile = await makeProfile({ id: live.id, cardId: live.cardId, businessName: live.businessName });
    await ageAccount(live.id, [live.cardId, second.id], profile.id);

    const waiting = await makeUserAccount("active");
    const draftOnly = await makeProfile({ id: waiting.id, cardId: waiting.cardId, businessName: "Old Corner Shop" }, { published: false });
    await withSystem((tx) => tx.update(users).set({ businessName: "Old Corner Shop" }).where(eq(users.id, waiting.id)));
    await ageAccount(waiting.id, [waiting.cardId], draftOnly.id);

    const check = async () => {
      for (const id of [live.publicId, second.publicId]) {
        for (const medium of ["q", "t"]) {
          const res = await scan(`/${medium}/${id}`);
          expect(res.status, `${medium} ${id}`).toBe(302);
          expect(res.location, `${medium} ${id}`).toBe(`${appUrl()}/p/${profile.slug}`);
        }
      }
      expect((await scan(`/q/${waiting.publicId}`)).location).toBe(`${appUrl()}/setup/${waiting.publicId}`);
      const soon = await setupPage(waiting.publicId);
      expect(soon.status).toBe(200);
      expect(soon.html).toContain("Old Corner Shop");
      expect(soon.html).toContain("This page is being built.");
      for (const card of [live.publicId, second.publicId, waiting.publicId]) expect((await cardRow(card)).status, card).toBe("active");
    };

    await check();
    await runJobs();
    await check();
  });
});
