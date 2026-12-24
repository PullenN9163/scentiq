import { describe, expect, it } from "vitest";

import { cutoutOf } from "./cutout";

const imageUrl = "https://fimgs.net/mdimg/perfume/375x500.9828.jpg";

describe("cutoutOf", () => {
  it("finds the cut-out beside a catalog photo, in two sizes", () => {
    expect(cutoutOf({ imageUrl })).toEqual({
      src: "https://fimgs.net/mdimg/perfume-thumbs/dark-375x500.9828.avif",
      srcSet: "https://fimgs.net/mdimg/perfume-thumbs/dark-375x500.9828.avif 375w, https://fimgs.net/mdimg/perfume-thumbs/dark-375x500.9828.2x.avif 750w",
      foot: 0.968,
    });
  });

  it("stands a wide bottle where it was measured", () => {
    expect(cutoutOf({ imageUrl, cutoutFoot: 0.892 })?.foot).toBe(0.892);
  });

  it("prefers a picture ScentIQ cut out, which always stands in the usual place", () => {
    expect(cutoutOf({ imageUrl, cutoutCode: "scent-1a2b", cutoutFoot: 0.7 })).toEqual({ src: "/api/cutouts/scent-1a2b/375", srcSet: "/api/cutouts/scent-1a2b/375 375w, /api/cutouts/scent-1a2b/750 750w", foot: 0.968 });
  });

  it("uses the picture of a fragrance's other entry on the catalog site", () => {
    const shared = cutoutOf({ imageUrl: null, cutoutCode: "catalog-9828", cutoutFoot: 0.88 });
    expect(shared).toEqual({ ...cutoutOf({ imageUrl }), foot: 0.88 });
    expect(cutoutOf({ imageUrl: null, cutoutCode: "catalog-noir-1a2b3c" })?.src).toBe("/api/cutouts/catalog-noir-1a2b3c/375");
  });

  it("has none for a member's own photo, another shop's photo, or no photo", () => {
    for (const other of [null, "/api/fragrances/1/image", "https://static.luckyscent.com/images/1.jpg", "https://fimgs.net.evil.example/mdimg/perfume/375x500.1.jpg"]) expect(cutoutOf({ imageUrl: other })).toBeNull();
  });
});
