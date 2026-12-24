import { describe, expect, it } from "vitest";

import { HOUSE_SHAPES as SHOWN, houseLabel, houseShape, houseStand } from "../../apps/web/features/bottle/house.ts";
import { HOUSE_SHAPES, houseBottle, measure } from "./house.ts";
import { pieces } from "./solid.ts";

describe("house bottles", () => {
  it("fills every shape with liquid and keeps its label on the face", () => {
    for (const shape of HOUSE_SHAPES) {
      const spec = houseBottle(shape, "#d98c2b");
      expect(pieces(spec).map((piece) => piece.role)).toEqual(expect.arrayContaining(["body", "cavity", "liquid", "tube", "art"]));
      for (const art of spec.art ?? []) if (art.kind === "box") expect(art.w).toBeLessThan(spec.body.w * 0.8);
    }
  });

  it("measures the pictures the way the app has them written down", () => {
    expect(SHOWN).toEqual([...HOUSE_SHAPES]);
    const seen = new Set<string>();
    for (let index = 0; seen.size < HOUSE_SHAPES.length; index += 1) {
      const brand = `House ${index}`;
      seen.add(houseShape(brand));
      const { tall, foot, label } = measure(houseShape(brand));
      expect(houseStand(brand)).toMatchObject({ tall, foot });
      expect(houseLabel(brand)).toEqual(label);
    }
  });
});
