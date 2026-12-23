import type { AccordKey } from "@/lib/accord";

/**
 * Unbranded bottles for fragrances nobody has a picture of. The house picks the glass and cap, so a
 * house always looks like itself; the leading accord picks the liquid. The pictures and the
 * measurements below come from scripts/bottles, which prints them again when a shape changes.
 */
type Place = { left: number; top: number; width: number; height: number };

/** The picture's own height in mm, then, in percent of it, the bottle's foot and its blank label. */
const HOUSES = {
  column: { tall: 156.99, foot: 96.57, label: { left: 37.68, top: 52.99, width: 24.65, height: 23.77 } },
  slab: { tall: 133.53, foot: 96.9, label: { left: 30.56, top: 49.31, width: 38.89, height: 26.1 } },
  cube: { tall: 115.08, foot: 96.3, label: { left: 26.98, top: 49.95, width: 46.04, height: 25.45 } },
  oval: { tall: 132.54, foot: 96.65, label: { left: 32.32, top: 52.19, width: 35.36, height: 24.96 } },
  flask: { tall: 144.18, foot: 96.83, label: { left: 31.95, top: 54.08, width: 36.1, height: 22.8 } },
  arch: { tall: 143.7, foot: 96.88, label: { left: 32.87, top: 50.48, width: 34.26, height: 27.12 } },
  drum: { tall: 119.84, foot: 93.81, label: { left: 27.98, top: 47.74, width: 44.04, height: 26.08 } },
  facet: { tall: 137.31, foot: 96.73, label: { left: 33.99, top: 49.45, width: 32.02, height: 25.52 } },
} satisfies Record<string, { tall: number; foot: number; label: Place }>;
export type HouseShape = keyof typeof HOUSES;
export const HOUSE_SHAPES = Object.keys(HOUSES) as HouseShape[];

/** Perfume the color of each accord family. */
export const LIQUIDS: Record<AccordKey, string> = {
  woody: "#c08a52",
  fresh: "#cfe6ea",
  amber: "#d98c2b",
  floral: "#f1bdb8",
  green: "#b9d3a0",
  citrus: "#f0d56a",
  spicy: "#c9622f",
  musk: "#ece0d3",
  gourmand: "#b8703f",
  aquatic: "#9cc6e4",
  neutral: "#eadcbd",
};

/** The same house always gets the same glass. */
export function houseShape(brand: string): HouseShape {
  let hash = 2166136261;
  for (const letter of brand.trim().toLowerCase()) hash = Math.imul(hash ^ letter.codePointAt(0)!, 16777619) >>> 0;
  return HOUSE_SHAPES[((hash ^ (hash >>> 15)) >>> 0) % HOUSE_SHAPES.length];
}

/** The picture of a house's bottle, with a blank label. */
export function houseStill(accord: AccordKey, brand: string): string {
  return `/bottles/${houseShape(brand)}-${accord}.webp`;
}

/** The same glass with nothing in it. */
export function houseEmpty(brand: string): string {
  return `/bottles/${houseShape(brand)}-empty.webp`;
}

/** Where the blank label sits in the picture, so the name can be set over it as real text. */
export function houseLabel(brand: string): Place {
  return HOUSES[houseShape(brand)].label;
}

/** The picture's own height in mm, and how far down it, in percent, the bottle stands. */
export function houseStand(brand: string): { tall: number; foot: number } {
  return HOUSES[houseShape(brand)];
}
