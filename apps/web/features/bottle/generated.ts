import type { AccordKey } from "@/lib/accord";

import type { Art, BottleSpec, Paint, Solid } from "./spec";

/**
 * Unbranded bottles for fragrances without a matched one. The house picks the glass and cap, so a
 * house always looks like itself; the leading accord picks the liquid.
 */
export const HOUSE_SHAPES = ["column", "slab", "cube", "oval", "flask", "arch", "drum", "facet"] as const;
export type HouseShape = (typeof HOUSE_SHAPES)[number];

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

const clear: Paint = { color: "#ffffff", finish: "glass", depth: 0 };
const PAINT = {
  black: { color: "#0d0d0e", finish: "lacquer" },
  gold: { color: "#d9b26a", finish: "metal" },
  silver: { color: "#d2d3d5", finish: "metal" },
  steel: { color: "#a9abae", finish: "satin" },
  bronze: { color: "#8a6a4a", finish: "satin" },
  walnut: { color: "#5b3a24", finish: "wood" },
  ash: { color: "#b98f63", finish: "wood" },
  stone: { color: "#c9c3b8", finish: "stone" },
} satisfies Record<string, Paint>;

const collar = (w: number, h: number, paint: Paint): Solid => ({ w, h, foot: 0.4, shoulder: 0.5, paint });
const ball = (size: number, paint: Paint): Solid => ({
  w: size, h: size, d: size, edge: "oval", paint,
  outline: [Array.from({ length: 15 }, (_, step) => { const t = (step / 14) * Math.PI; return [(1 - Math.cos(t)) / 2, Math.max(0.02, Math.sin(t))] as const; })],
});

type House = Pick<BottleSpec, "body" | "stack"> & { label: { y: number; w: number; h: number } };

const HOUSES: Record<HouseShape, House> = {
  column: {
    body: { w: 46, h: 104, foot: 2.5, shoulder: 5, base: 11, wall: 3, paint: clear },
    stack: [collar(21, 5, PAINT.silver), { w: 27, h: 30, foot: 0.5, shoulder: 1, paint: PAINT.black }],
    label: { y: 48, w: 28, h: 36 },
  },
  slab: {
    body: { w: 62, h: 92, d: 27, edge: 4, foot: 2, shoulder: 3, base: 10, wall: 3, paint: clear },
    stack: [collar(20, 4, PAINT.silver), { w: 32, h: 25, d: 21, edge: 1.5, foot: 0.4, shoulder: 0.9, paint: PAINT.silver }],
    label: { y: 45, w: 38, h: 34 },
  },
  cube: {
    body: { w: 68, h: 66, d: 42, edge: 5, foot: 2.5, shoulder: 4, base: 13, wall: 4, paint: clear },
    stack: [collar(24, 4, PAINT.bronze), { w: 34, h: 30, foot: 0.8, shoulder: 2, paint: PAINT.walnut }],
    label: { y: 37, w: 38, h: 28 },
  },
  oval: {
    body: { w: 74, h: 82, d: 36, edge: "oval", foot: 4, shoulder: 12, base: 10, wall: 3, paint: clear },
    stack: [collar(20, 7, PAINT.gold), ball(29, PAINT.gold)],
    label: { y: 41, w: 34, h: 32 },
  },
  flask: {
    body: {
      w: 70, h: 98, d: 32, edge: 9, foot: 3, base: 10, wall: 3, paint: clear,
      outline: [[[0, 0.86, 0.95], [0.3, 0.97, 1], [0.62, 1, 1], [0.8, 0.86, 0.92], [0.92, 0.5, 0.72], [1, 0.34, 0.66]]],
    },
    stack: [collar(21, 5, PAINT.gold), { w: 25, h: 27, foot: 0.5, shoulder: 3, paint: PAINT.black }],
    label: { y: 44, w: 38, h: 32 },
  },
  arch: {
    body: {
      w: 62, h: 104, d: 30, edge: 6, foot: 2.5, base: 11, wall: 3, paint: clear,
      outline: [[[0, 1], [0.62, 1], [0.76, 0.95], [0.87, 0.8], [0.95, 0.56], [1, 0.36]]],
    },
    stack: [collar(19, 4, PAINT.steel), { w: 28, h: 22, foot: 1, shoulder: 4, paint: PAINT.stone }],
    label: { y: 46, w: 36, h: 38 },
  },
  drum: {
    body: { w: 78, h: 74, d: 40, edge: 18, foot: 5, shoulder: 7, base: 12, wall: 3.5, paint: clear },
    stack: [collar(23, 5, PAINT.silver), { w: 38, h: 20, foot: 0.6, shoulder: 1.4, paint: PAINT.ash }],
    label: { y: 38, w: 38, h: 30 },
  },
  facet: {
    body: { w: 58, h: 90, d: 34, edge: 9, cut: true, foot: 1.5, shoulder: 5, base: 12, wall: 3, paint: clear },
    stack: [collar(21, 5, PAINT.gold), { w: 28, h: 28, d: 28, edge: 7, cut: true, foot: 0.4, shoulder: 3, paint: PAINT.gold }],
    label: { y: 46, w: 32, h: 34 },
  },
};

/** The same house always gets the same glass. */
export function houseShape(brand: string): HouseShape {
  let hash = 2166136261;
  for (const letter of brand.trim().toLowerCase()) hash = Math.imul(hash ^ letter.codePointAt(0)!, 16777619) >>> 0;
  return HOUSE_SHAPES[((hash ^ (hash >>> 15)) >>> 0) % HOUSE_SHAPES.length];
}

/** Breaks a name over at most `rows` lines that each fit, shrinking the letters when it must. */
function lines(words: string, width: number, size: number, rows: number): { rows: string[]; size: number } {
  const each = words.trim().split(/\s+/);
  for (let letters = size; ; letters -= 0.25) {
    const room = width / (letters * 0.52);
    const out: string[] = [];
    for (const word of each) {
      const last = out.at(-1);
      if (last !== undefined && last.length + 1 + word.length <= room) out[out.length - 1] = `${last} ${word}`;
      else out.push(word);
    }
    if ((out.length <= rows && out.every((row) => row.length <= room)) || letters <= 2) return { rows: out.slice(0, rows), size: letters };
  }
}

/** How high the liquid stands in a new bottle. */
const FULL = 0.9;

const INK = "#2f2a25";

/** The label: cream paper, a hairline, the name and the house. Without a name it is left blank. */
function label({ y, w, h }: House["label"], name?: string, brand?: string): Art[] {
  const paper: Art[] = [
    { kind: "box", y, w, h, fill: "#f6f1e7", radius: 0.6 },
    { kind: "box", y, w: w - 2.4, h: h - 2.4, stroke: "#b7a88f", line: 0.18, radius: 0.3 },
  ];
  if (!name) return paper;
  const title = lines(name, w - 6, 6, 3);
  const house = brand ? lines(brand.toUpperCase(), (w - 6) * 0.76, 2.2, 1) : null;
  const step = title.size * 1.14;
  const first = y + ((title.rows.length - 1) * step) / 2 + (house ? 1 : -title.size * 0.33);
  return [
    ...paper,
    ...title.rows.map((row, index): Art => ({ kind: "text", text: row, y: first - index * step, size: title.size, color: INK, font: "serif" })),
    ...(house ? [{ kind: "text", text: house.rows[0], y: y - h / 2 + 4.2, size: house.size, color: INK, font: "sans", spacing: 0.25 } satisfies Art] : []),
  ];
}

export function generatedBottle(accord: AccordKey, brand: string, name?: string): BottleSpec {
  return houseBottle(houseShape(brand), accord, name, brand);
}

export function houseBottle(shape: HouseShape, accord: AccordKey, name?: string, brand?: string): BottleSpec {
  const { body, stack, label: place } = HOUSES[shape];
  return { body, stack, liquid: { color: LIQUIDS[accord], fill: FULL }, art: label(place, name, brand), lift: 0.2 };
}

/** The ready-made picture of that bottle, with a blank label. */
export function houseStill(accord: AccordKey, brand: string): string {
  return `/bottles/${houseShape(brand)}-${accord}.webp`;
}

/** The same glass with nothing in it. */
export function houseEmpty(brand: string): string {
  return `/bottles/${houseShape(brand)}-empty.webp`;
}

/** How a house's picture is framed. Follows the camera in scripts/bottles/render.py. */
function framed(shape: HouseShape) {
  const { body, stack } = HOUSES[shape];
  const depth = Math.max(...[body, ...stack].map((solid) => solid.d ?? solid.w));
  const wide = Math.max(...[body, ...stack].map((solid) => solid.w));
  const tall = body.h + stack.reduce((sum, solid) => sum + solid.h, 0);
  const distance = (Math.max(tall * 1.05, (wide * 1.06) / 0.75) * 100) / 24 + depth;
  const front = (body.d ?? body.w) / 2;
  const high = (distance - front) * 0.24;
  // The camera looks slightly down, so the front of the bottle sits a little lower than its middle.
  const down = (y: number) => 50 - ((y - tall / 2 - front * 0.045) / high) * 100;
  return { body, distance, high, down };
}

/**
 * Where the blank label sits in that picture, in percent of its width and height, so the name can
 * be set over it as real text.
 */
export function houseLabel(brand: string): { left: number; top: number; width: number; height: number } {
  const shape = houseShape(brand);
  const { label: place } = HOUSES[shape];
  const { high, down } = framed(shape);
  const width = (place.w / (high * 0.75)) * 100;
  return { left: 50 - width / 2, top: down(place.y + place.h / 2), width, height: (place.h / high) * 100 };
}

/**
 * How a house's bottle stands in its picture: the picture's own height in mm, and how far down it,
 * in percent, the bottle's foot and the top of its liquid are when it is `left` full (0 to 1).
 */
export function houseStand(brand: string, left = 1): { tall: number; foot: number; surface: number } {
  const { body, distance, down } = framed(houseShape(brand));
  const base = body.base ?? 0;
  const inside = body.h - (body.wall ?? 0) - base;
  return { tall: distance * 0.24, foot: down(0), surface: down(base + inside * FULL * Math.max(0, Math.min(1, left))) };
}
