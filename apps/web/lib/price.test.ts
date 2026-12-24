import { describe, expect, it } from "vitest";

import { dollars, priceFrom } from "./price";

describe("prices", () => {
  it("shows cents only when there are some", () => {
    expect(dollars("98.00")).toBe("$98");
    expect(dollars("1298.50")).toBe("$1,298.50");
    expect(dollars("0.00")).toBe("$0");
    expect(dollars(null)).toBeNull();
    expect(dollars("n/a")).toBeNull();
  });

  it("names the shop, and says nothing without one", () => {
    expect(priceFrom({ price_from: "98.00", price_from_shop: "FragranceNet" })).toBe("From $98 at FragranceNet");
    expect(priceFrom({ price_from: null, price_from_shop: null })).toBeNull();
    expect(priceFrom({})).toBeNull();
  });
});
