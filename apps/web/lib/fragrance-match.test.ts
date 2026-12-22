import { expect, it } from "vitest";
import { fragranceSummary } from "@/test/catalog-fixtures";
import { fragranceMatcher } from "./fragrance-match";

it("matches partial words across the shelf label in any order", () => {
  const item = fragranceSummary({ name: "Crème & Cedar", concentration: "Eau de Parfum" });
  expect(fragranceMatcher(`ced edp ${item.brand.name} CREM`)(item)).toBe(true);
  expect(fragranceMatcher("ced missing")(item)).toBe(false);
  expect(fragranceMatcher(" ")(item)).toBe(true);
});
