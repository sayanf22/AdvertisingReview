import { describe, expect, it } from "vitest";
import { GOOGLE_REVIEW_HOSTS, googleReviewUrlAllowed } from "@/lib/google-review";

describe("Google review link allowlist (star rating block)", () => {
  it("accepts Google's review and Maps links", () => {
    for (const url of [
      "https://g.page/r/CabcXYZ/review",
      "https://g.page/mehra-sweets",
      "  https://g.page/r/CabcXYZ/review  ",
      "HTTPS://G.PAGE/r/CabcXYZ/review",
      "https://search.google.com/local/writereview?placeid=ChIJabc",
      "https://search.google.com/local/reviews?placeid=ChIJabc",
      "https://www.google.com/maps",
      "https://www.google.com/maps/place/Mehra+Sweets/@26.9,75.8,17z",
      "https://maps.google.com/",
      "https://maps.google.com/maps?cid=123",
      "https://maps.app.goo.gl/AbC_12-x",
    ]) {
      expect(googleReviewUrlAllowed(url), url).toBe(true);
    }
  });

  it("refuses other schemes, hosts, look-alikes, redirectors, userinfo, ports and over-long links", () => {
    for (const url of [
      "",
      "g.page/r/CabcXYZ/review",
      "http://g.page/r/CabcXYZ/review",
      "https://g.page/",
      "https://g.page",
      "https://google.com/maps",
      "https://goo.gl/maps/abc",
      "https://g.co/kgs/abc",
      "https://evil.example/r",
      "https://g.page.evil.example/r/x",
      "https://www.google.com.evil.example/maps",
      "https://evil.example@g.page/r/x",
      "https://user:pw@g.page/r/x",
      "https://:@g.page/r/x",
      "https://www.google.com/url?q=https://evil.example",
      "https://maps.google.com/url?q=https://evil.example",
      "https://www.google.com/mapsx",
      "https://search.google.com/search?q=x",
      "https://maps.app.goo.gl/",
      "https://maps.app.goo.gl/abc/def",
      `https://maps.app.goo.gl/${"a".repeat(65)}`,
      "https://sub.g.page/r/x",
      "https://g.page:443/r/x",
      "https://g.page:8443/r/x",
      "javascript:alert(1)",
      "data:text/html,<b>x</b>",
      "https://g.page/r/x y",
      "https://g.page/r/x\u0000",
      "https://g.page/r/\nx",
      "https://g.page/r/\tx",
      "https://evil.example\\@g.page/r/x",
      `https://g.page/r/${"a".repeat(301 - "https://g.page/r/".length)}`,
    ]) {
      expect(googleReviewUrlAllowed(url), JSON.stringify(url)).toBe(false);
    }
  });

  it("allows a link of exactly 300 characters", () => {
    const url = `https://g.page/r/${"a".repeat(300 - "https://g.page/r/".length)}`;
    expect(url).toHaveLength(300);
    expect(googleReviewUrlAllowed(url)).toBe(true);
  });

  it("lists exactly the five allowed hosts", () => {
    expect(Object.keys(GOOGLE_REVIEW_HOSTS).sort()).toEqual(["g.page", "maps.app.goo.gl", "maps.google.com", "search.google.com", "www.google.com"]);
  });
});
