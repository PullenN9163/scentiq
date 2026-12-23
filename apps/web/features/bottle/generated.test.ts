import { describe, expect, it } from "vitest";

import { ACCORD_KEYS } from "@/lib/accord";

import { HOUSE_SHAPES, generatedBottle, houseBottle, houseLabel, houseShape, houseStill } from "./generated";
import { pieces } from "./solid";

const BRANDS = ["Chanel", "Le Labo", "Dior", "Afnan", "Byredo", "Lattafa Perfumes", "Xerjoff", "Guerlain", "Creed", "Tom Ford", "Zara", "Montale", "Mancera", "Hermès", "Nishane", "Amouage", "Rasasi", "Kilian", "Diptyque", "Gucci", "Prada", "Armaf", "Loewe", "Jo Malone", "Maison Margiela", "Ajmal", "Penhaligon's", "Etro", "Floris", "Bvlgari"];

describe("generated bottles", () => {
  it("gives a house the same glass every time, and houses every kind of glass", () => {
    expect(houseShape("Le Labo")).toBe(houseShape("  le labo "));
    expect(new Set(BRANDS.map(houseShape)).size).toBe(HOUSE_SHAPES.length);
  });

  it("fills every shape with liquid and keeps its label on the face", () => {
    for (const shape of HOUSE_SHAPES) {
      const spec = houseBottle(shape, "amber");
      expect(pieces(spec).map((piece) => piece.role)).toEqual(expect.arrayContaining(["body", "cavity", "liquid", "tube", "art"]));
      for (const art of spec.art ?? []) if (art.kind === "box") expect(art.w).toBeLessThan(spec.body.w * 0.8);
    }
  });

  it("fits long names and houses on the label", () => {
    const words = (generatedBottle("woody", "Maison Francis Kurkdjian", "Baccarat Rouge 540 Extrait de Parfum Limited").art ?? []).filter((art) => art.kind === "text");
    expect(words.length).toBeGreaterThan(1);
    expect(words.map((art) => art.text).join(" ")).toContain("Baccarat Rouge 540");
    for (const art of words) expect(art.text.length * art.size * 0.52).toBeLessThan(40);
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
