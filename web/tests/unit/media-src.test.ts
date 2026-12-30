import { describe, expect, it } from "vitest";
import { dishSrcSet, SMALL_MEDIA_WIDTH, smallMediaSrc } from "@/lib/media-src";

const ID = "0b9f6c1e-7d3a-4c2b-9e8f-1a2b3c4d5e6f";

describe("media-src", () => {
  it("names the 320 px copy of an uploaded image", () => {
    expect(SMALL_MEDIA_WIDTH).toBe(320);
    expect(smallMediaSrc(`/media/${ID}.webp`)).toBe(`/media/${ID}-320.webp`);
    expect(dishSrcSet(`/media/${ID}.webp`)).toBe(`/media/${ID}-320.webp 320w, /media/${ID}.webp 640w`);
  });

  it("gives nothing for an empty or missing source", () => {
    expect(smallMediaSrc(undefined)).toBeNull();
    expect(smallMediaSrc("")).toBeNull();
    expect(dishSrcSet(undefined)).toBeUndefined();
    expect(dishSrcSet("")).toBeUndefined();
  });

  it("gives nothing for data URLs and other paths", () => {
    for (const src of [
      "data:image/webp;base64,UklGRg==",
      `/media/${ID}-320.webp`,
      `/media/${ID}.png`,
      `/media/${ID.toUpperCase()}.webp`,
      `https://example.com/media/${ID}.webp`,
      `/media/${ID}.webp?x=1`,
      "/media/../etc/passwd",
      "/favicon.ico",
    ]) {
      expect(smallMediaSrc(src)).toBeNull();
      expect(dishSrcSet(src)).toBeUndefined();
    }
  });
});
