import { describe, expect, it } from "vitest";

import { dollars, priceFrom, typedAmount } from "./price";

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

  it("says which bottle a price is for", () => {
    expect(priceFrom({ price_from: "18.00", price_from_shop: "Sephora", price_from_ml: 10 })).toBe("From $18 for 10 ml at Sephora");
  });

  it.each([
    ["$1,120.50", "1120.50"],
    ["1,120", "1120"],
    ["12,345,678.9", "12345678.9"],
    ["129,50", "129.50"],
    ["1.120,50", "1120.50"],
    ["1.120.000", "1120000"],
    ["0", "0"],
    ["", ""],
    // Not clear enough to save, so the form says so.
    ["12,34,5", "12,34,5"],
    ["1.120", "1.120"],
  ])("reads a typed %s as %s", (typed, saved) => expect(typedAmount(typed)).toBe(saved));
});
