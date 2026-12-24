/**
 * A bottle as data: solids in millimetres, how each is finished, and what is printed on the front.
 * The browser model, the ray-traced stills and the label art are all made from the same record.
 */

export type Finish = "glass" | "frost" | "lacquer" | "metal" | "satin" | "plastic" | "sparkle" | "wood" | "stone" | "fabric";

export type Paint = {
  color: string;
  /** Color at the bottom, when the finish fades from top to bottom. */
  to?: string;
  finish: Finish;
  /** For glass: 0 is clear, 1 can no longer be seen through. */
  depth?: number;
};

/** One point of a silhouette: height, width and depth, each as a share of the solid's own size. */
export type OutlinePoint = readonly [y: number, w: number, d?: number];

export type Front = {
  /** Corners in order around the outline, as shares of the width (-0.5 to 0.5) and height (0 to 1). */
  points: readonly (readonly [x: number, y: number])[];
  /** Rounds the outline through its points. */
  smooth?: boolean;
  /** Thickness at the outline, as a share of the depth. */
  rim?: number;
  /** How the face rises from the rim: a flat panel, one point in the middle, or a dome. */
  face?: "flat" | "peak" | "round";
};

/** One point of a tube: where it is, its half width across the curve, and its half depth. */
export type PathPoint = readonly [x: number, y: number, r: number, d?: number, z?: number];

export type Solid = {
  w: number;
  h: number;
  /** Front to back. Left out, the solid is round. */
  d?: number;
  /** Radius of the upright edges, or "oval" for an elliptical cross-section. Left out, it is as round as it can be. */
  edge?: number | "oval";
  /** Flat, cut corners instead of round ones. */
  cut?: boolean;
  /** Rounding where the sides meet the bottom and the top. */
  foot?: number;
  shoulder?: number;
  /**
   * The silhouette, bottom to top, as smooth runs. A new run starts a hard corner.
   * Left out, the sides are straight.
   */
  outline?: readonly (readonly OutlinePoint[])[];
  /** Raised or sunken bands around the solid: how many, and how deep in mm. */
  ribs?: { count: number; depth: number; upright?: boolean };
  /** Cut like a gem: this many flat sides, each level turned half a side from the one below unless `straight`. */
  facets?: { sides: number; straight?: boolean };
  /** A silhouette seen from the front, given thickness: stars, hearts, crests. */
  front?: Front;
  /** A tube along a curve: heels, handles, bows. In mm; `w` and `h` then only describe its size. */
  path?: readonly PathPoint[];
  /** Turns the solid about its own axis from bottom to top, in degrees. */
  twist?: number;
  paint: Paint;
};

export type Part = Solid & {
  /** Middle of the part's bottom, from the middle of the bottle's bottom: right, up, toward the viewer. */
  at: readonly [x: number, y: number, z: number];
  /** Degrees about each axis, applied around `at`. */
  tilt?: readonly [x: number, y: number, z: number];
};

export type LettersFont = "serif" | "didone" | "sans" | "wide" | "condensed" | "bold" | "script" | "slab" | "type" | "arabic";

/** Front art, in millimetres from the middle of the bottle's bottom edge. `foil` prints it as metal. */
export type Art = { foil?: boolean } & (
  | { kind: "text"; text: string; y: number; size: number; color: string; font?: LettersFont; x?: number; spacing?: number; turn?: number; align?: "left" | "center" | "right"; width?: number }
  | { kind: "box"; y: number; w: number; h: number; x?: number; fill?: string; stroke?: string; line?: number; radius?: number; turn?: number }
  | { kind: "ring"; y: number; r: number; x?: number; fill?: string; stroke?: string; line?: number }
  | { kind: "path"; d: string; y: number; scale: number; x?: number; fill?: string; stroke?: string; line?: number }
);

export type BottleSpec = {
  body: Solid & {
    /** Glass thickness at the sides and the base. */
    wall?: number;
    base?: number;
  };
  /** Absent when the body cannot be seen through. */
  liquid?: { color: string; fill?: number };
  /** Collar, pump and cap, stacked on the shoulder from the bottom up. */
  stack: readonly Solid[];
  parts?: readonly Part[];
  art?: readonly Art[];
  /** How far the printed face stands off the body, when a plate or panel carries it. */
  lift?: number;
};

/** How the shape is known. */
export type BottleConfidence = "measured" | "estimated" | "generated";
