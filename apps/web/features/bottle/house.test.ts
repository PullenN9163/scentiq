import { describe, expect, it } from "vitest";

import { ACCORD_KEYS } from "@/lib/accord";

import { HOUSE_SHAPES, houseLabel, houseShape, houseStill } from "./house";

const BRANDS = ["Chanel", "Le Labo", "Dior", "Afnan", "Byredo", "Lattafa Perfumes", "Xerjoff", "Guerlain", "Creed", "Tom Ford", "Zara", "Montale", "Mancera", "Hermès", "Nishane", "Amouage", "Rasasi", "Kilian", "Diptyque", "Gucci", "Prada", "Armaf", "Loewe", "Jo Malone", "Maison Margiela", "Ajmal", "Penhaligon's", "Etro", "Floris", "Bvlgari"];

describe("unbranded bottles", () => {
  it("gives a house the same glass every time, and houses every kind of glass", () => {
    expect(houseShape("Le Labo")).toBe(houseShape("  le labo "));
    expect(new Set(BRANDS.map(houseShape)).size).toBe(HOUSE_SHAPES.length);
  });

  it("points at a picture and a label inside its frame", () => {
    for (const accord of ACCORD_KEYS) expect(houseStill(accord, "Dior")).toMatch(new RegExp(`^/bottles/[a-z]+-${accord}\\.webp$`));
    for (const brand of BRANDS) {
      const { left, top, width, height } = houseLabel(brand);
      expect(Math.min(left, top)).toBeGreaterThan(0);
      expect(Math.max(left + width, top + height)).toBeLessThan(100);
    }
  });
});
