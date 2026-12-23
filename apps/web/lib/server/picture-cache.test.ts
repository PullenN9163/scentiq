import { describe, expect, it } from "vitest";

import { PictureCache } from "./picture-cache";

const picture = (size: number) => ({ body: new Uint8Array(size), type: "image/webp" });

describe("PictureCache", () => {
  it("drops the least recently used picture once it is full", () => {
    const cache = new PictureCache(80);
    for (const key of ["a", "b", "c", "d", "e", "f", "g", "h"]) cache.set(key, picture(10));
    expect(cache.get("a")).toBeDefined();
    cache.set("i", picture(10));
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBeDefined();
    expect(cache.get("i")).toBeDefined();
  });

  it("counts a replaced picture once and skips one that would crowd out the rest", () => {
    const cache = new PictureCache(80);
    for (let round = 0; round < 20; round += 1) cache.set("a", picture(10));
    cache.set("b", picture(10));
    expect(cache.get("a")).toBeDefined();
    cache.set("huge", picture(40));
    expect(cache.get("huge")).toBeUndefined();
    expect(cache.get("b")).toBeDefined();
  });
});
