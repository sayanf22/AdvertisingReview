import { beforeEach, describe, expect, it } from "vitest";
import type { LivePage } from "@/server/tracking/live-page";
import { cachedLivePage, cacheLivePage, forgetLivePage } from "@/server/tracking/live-page-cache";

/** The live-page cache behind beacons, /go links and alerts (review #5). */

const page = (slug: string, profileId = `p-${slug}`): LivePage => ({
  profileId,
  qrId: "q",
  userId: "u",
  slug,
  profile: { kind: "business", links: [] },
});

const T0 = 1_000_000;
const forgetAll = () => {
  for (let i = 0; i < 5_001; i++) forgetLivePage({ slug: `s${i}` });
  for (const slug of ["a", "b", "old", "new"]) forgetLivePage({ slug });
};

describe("live page cache", () => {
  beforeEach(forgetAll);

  it("returns a cached page until 60 s have passed", () => {
    cacheLivePage(page("a"), T0);
    expect(cachedLivePage("a", T0 + 59_999)?.slug).toBe("a");
    expect(cachedLivePage("a", T0 + 60_000)).toBeNull();
    expect(cachedLivePage("a", T0)).toBeNull();
    expect(cachedLivePage("b", T0)).toBeNull();
  });

  it("keeps at most 5,000 pages and drops the oldest first", () => {
    for (let i = 0; i < 5_000; i++) cacheLivePage(page(`s${i}`), T0);
    cacheLivePage(page("s0"), T0);
    expect(cachedLivePage("s0", T0)).not.toBeNull();
    cacheLivePage(page("s5000"), T0);
    expect(cachedLivePage("s0", T0)).toBeNull();
    expect(cachedLivePage("s1", T0)).not.toBeNull();
    expect(cachedLivePage("s5000", T0)).not.toBeNull();
  });

  it("forgets by slug, and every slug of a profile by its id", () => {
    cacheLivePage(page("a"), T0);
    cacheLivePage(page("old", "shop"), T0);
    cacheLivePage(page("new", "shop"), T0);
    forgetLivePage({ slug: "a" });
    expect(cachedLivePage("a", T0)).toBeNull();
    expect(cachedLivePage("old", T0)).not.toBeNull();
    forgetLivePage({ profileId: "shop" });
    expect(cachedLivePage("old", T0)).toBeNull();
    expect(cachedLivePage("new", T0)).toBeNull();
    forgetLivePage({ slug: null, profileId: null });
  });
});
