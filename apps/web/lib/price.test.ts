import { describe, expect, it } from "vitest";

import { dollars, shopSearch, typedAmount } from "./price";

describe("prices", () => {
  it("shows cents only when there are some", () => {
    expect(dollars("98.00")).toBe("$98");
    expect(dollars("1298.50")).toBe("$1,298.50");
    expect(dollars("0.00")).toBe("$0");
    expect(dollars(null)).toBeNull();
    expect(dollars("n/a")).toBeNull();
  });

  it("searches for the house and name once each", () => {
    expect(shopSearch("Le Labo", "Another 13")).toBe("https://www.google.com/search?udm=28&q=Le+Labo+Another+13");
    expect(shopSearch("Dior", "Miss Dior & More")).toBe("https://www.google.com/search?udm=28&q=Miss+Dior+%26+More");
    expect(shopSearch("Avon", "Savon Blanc")).toBe("https://www.google.com/search?udm=28&q=Avon+Savon+Blanc");
    expect(shopSearch("Hermès", "Eau d'Hermes")).toBe("https://www.google.com/search?udm=28&q=Eau+d%27Hermes");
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
