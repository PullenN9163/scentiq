import type { BottleSpec, Front, OutlinePoint, Paint, Part, PathPoint, Solid } from "./spec.ts";

/** Plain triangles, so the same shapes can go to the browser, the renderer and the tests. */
export type Mesh = { positions: number[]; indices: number[] };

/** One level of a solid: its height, width, depth and corner radius. */
type Ring = { y: number; w: number; d: number; r: number };

const CORNER_STEPS = 10;
const ROUNDING_STEPS = 8;
const SMOOTH_STEPS = 14;
export const RING_POINTS = 4 * (CORNER_STEPS + 1);

function depthOf(solid: Solid): number {
  return solid.d ?? solid.w;
}

/** A smooth curve through a run of points that never overshoots them (monotone cubic). */
function smoothRun(run: readonly OutlinePoint[]): [number, number, number][] {
  const points = run.map(([y, w, d]) => [y, w, d ?? w] as [number, number, number]);
  if (points.length < 3) return points;
  const slopes = (axis: 1 | 2) => {
    const step = points.slice(1).map((point, index) => (point[axis] - points[index][axis]) / Math.max(1e-6, point[0] - points[index][0]));
    return points.map((_, index) => {
      if (index === 0) return step[0];
      if (index === points.length - 1) return step[step.length - 1];
      const [a, b] = [step[index - 1], step[index]];
      return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
    });
  };
  const tangents = [slopes(1), slopes(2)];
  const out: [number, number, number][] = [points[0]];
  for (let index = 1; index < points.length; index += 1) {
    const [from, to] = [points[index - 1], points[index]];
    const span = to[0] - from[0];
    for (let step = 1; step <= SMOOTH_STEPS; step += 1) {
      const t = step / SMOOTH_STEPS;
      const value = (axis: 1 | 2) => {
        const [m0, m1] = [tangents[axis - 1][index - 1] * span, tangents[axis - 1][index] * span];
        return (2 * t ** 3 - 3 * t ** 2 + 1) * from[axis] + (t ** 3 - 2 * t ** 2 + t) * m0 + (3 * t ** 2 - 2 * t ** 3) * to[axis] + (t ** 3 - t ** 2) * m1;
      };
      out.push([from[0] + span * t, value(1), value(2)]);
    }
  }
  return out;
}

/** The levels of a solid from bottom to top, with its edges rounded. */
export function rings(solid: Solid): Ring[] {
  const { w, h, foot = 0, shoulder = 0 } = solid;
  const d = depthOf(solid);
  const levels: [number, number, number][] = (solid.outline ?? [[[0, 1], [1, 1]]]).flatMap((run) => smoothRun(run)).map(([y, a, b]) => [y * h, a * w, b * d]);
  const at = (y: number): [number, number] => {
    for (let index = 1; index < levels.length; index += 1) {
      const [low, high] = [levels[index - 1], levels[index]];
      if (y <= high[0] && high[0] > low[0]) {
        const t = Math.max(0, (y - low[0]) / (high[0] - low[0]));
        return [low[1] + (high[1] - low[1]) * t, low[2] + (high[2] - low[2]) * t];
      }
    }
    const last = levels[levels.length - 1];
    return [last[1], last[2]];
  };
  const heights = new Set<number>();
  for (let step = 0; step <= ROUNDING_STEPS; step += 1) {
    const angle = (step / ROUNDING_STEPS) * (Math.PI / 2);
    if (foot) heights.add(foot * (1 - Math.cos(angle)));
    if (shoulder) heights.add(h - shoulder * (1 - Math.cos(angle)));
  }
  const inset = (y: number) => {
    if (foot && y < foot) return foot - Math.sqrt(Math.max(0, foot ** 2 - (foot - y) ** 2));
    if (shoulder && y > h - shoulder) return shoulder - Math.sqrt(Math.max(0, shoulder ** 2 - (y - h + shoulder) ** 2));
    return 0;
  };
  const wanted: [number, number, number][] = [
    ...levels,
    ...[...heights].filter((y) => !levels.some((level) => Math.abs(level[0] - y) < 1e-6)).map((y) => [y, ...at(y)] as [number, number, number]),
    ...(solid.ribs && !solid.ribs.upright ? ribLevels(solid.ribs.count, h, at) : []),
    ...(solid.twist ? Array.from({ length: 33 }, (_, index) => [(h * index) / 32, ...at((h * index) / 32)] as [number, number, number]) : []),
  ];
  // Levels at one height keep the order they were written in: that is what makes a ledge.
  const ordered = wanted.map((level, index) => ({ level, index })).sort((a, b) => a.level[0] - b.level[0] || a.index - b.index);
  return ordered.map(({ level: [y, width, depth] }) => {
    const cut = 2 * inset(y) + (solid.ribs && !solid.ribs.upright ? ribInset(solid.ribs, y / h) : 0);
    const [rw, rd] = [Math.max(0.02, width - cut), Math.max(0.02, depth - cut)];
    const most = Math.min(rw, rd) / 2;
    const edge = solid.edge === "oval" ? 0 : (solid.edge ?? most);
    // Corners keep their share as a solid narrows, so a tapering box stays a box.
    return { y, w: rw, d: rd, r: Math.min(most, Math.max(0, edge * Math.min(1, rw / w + 0.15) - inset(y) * 0.5)) };
  });
}

function ribLevels(count: number, h: number, at: (y: number) => [number, number]): [number, number, number][] {
  const steps = count * 8;
  return Array.from({ length: steps - 1 }, (_, index) => { const y = (h * (index + 1)) / steps; return [y, ...at(y)]; });
}

function ribInset(ribs: { count: number; depth: number }, share: number): number {
  return ribs.depth * (1 - Math.abs(Math.sin(Math.PI * ribs.count * share)));
}

/** The outline of one level, seen from above, starting at the front and going round. */
function section(solid: Solid, { w, d, r }: Ring): [number, number][] {
  const points: [number, number][] = [];
  if (solid.edge === "oval") {
    for (let index = 0; index < RING_POINTS; index += 1) {
      const angle = Math.PI / 4 + (index / RING_POINTS) * Math.PI * 2;
      points.push([(w / 2) * Math.cos(angle), (d / 2) * Math.sin(angle)]);
    }
  } else {
    for (let corner = 0; corner < 4; corner += 1) {
      const start = (corner * Math.PI) / 2;
      const cx = (corner === 0 || corner === 3 ? 1 : -1) * (w / 2 - r);
      const cz = (corner < 2 ? 1 : -1) * (d / 2 - r);
      for (let step = 0; step <= CORNER_STEPS; step += 1) {
        const t = step / CORNER_STEPS;
        const from: [number, number] = [cx + r * Math.cos(start), cz + r * Math.sin(start)];
        const to: [number, number] = [cx + r * Math.cos(start + Math.PI / 2), cz + r * Math.sin(start + Math.PI / 2)];
        points.push(solid.cut ? [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t] : [cx + r * Math.cos(start + (t * Math.PI) / 2), cz + r * Math.sin(start + (t * Math.PI) / 2)]);
      }
    }
  }
  if (!solid.ribs?.upright) return points;
  const { count, depth } = solid.ribs;
  return points.map(([x, z]) => {
    const angle = Math.atan2(z, x);
    const scale = 1 - (depth / Math.max(w, d)) * (1 - Math.abs(Math.sin((angle * count) / 2)));
    return [x * scale, z * scale];
  });
}

/** Flat triangles between levels of a cut gem, so every facet stays flat. */
function gem(solid: Solid, flip = false): Mesh {
  const { sides, straight } = solid.facets!;
  const levels = (solid.outline ?? [[[0, 1], [1, 1]]]).flat().map(([y, w, d]) => ({ y: y * solid.h, w: w * solid.w, d: (d ?? w) * depthOf(solid) }));
  const positions: number[] = [];
  const indices: number[] = [];
  const reach = 1 / Math.cos(Math.PI / sides);
  const at = (level: number, index: number): number[] => {
    const angle = ((index + (straight || level % 2 === 0 ? 0.5 : 0)) / sides) * Math.PI * 2 + Math.PI / 2;
    const { y, w, d } = levels[level];
    return [(w / 2) * reach * Math.cos(angle), y, (d / 2) * reach * Math.sin(angle)];
  };
  const face = (...corners: number[][]) => {
    const first = positions.length / 3;
    corners.forEach((corner) => positions.push(...corner));
    for (let index = 1; index + 1 < corners.length; index += 1) indices.push(...(flip ? [first, first + index, first + index + 1] : [first, first + index + 1, first + index]));
  };
  for (let level = 0; level + 1 < levels.length; level += 1) {
    for (let index = 0; index < sides; index += 1) {
      if (straight) face(at(level, index), at(level, index + 1), at(level + 1, index + 1), at(level + 1, index));
      else if (level % 2 === 0) {
        face(at(level, index), at(level, index + 1), at(level + 1, index + 1));
        face(at(level, index), at(level + 1, index + 1), at(level + 1, index));
      } else {
        face(at(level, index), at(level, index + 1), at(level + 1, index));
        face(at(level, index + 1), at(level + 1, index + 1), at(level + 1, index));
      }
    }
  }
  const around = Array.from({ length: sides }, (_, index) => index);
  face(...around.map((index) => at(0, sides - 1 - index)));
  face(...around.map((index) => at(levels.length - 1, index)));
  return { positions, indices };
}

/** The outline of a silhouette, in shares, counterclockwise, with extra points where it is smooth. */
function outlineOf({ points, smooth }: Front): [number, number][] {
  const area = points.reduce((sum, [x, y], index) => { const [nx, ny] = points[(index + 1) % points.length]; return sum + x * ny - nx * y; }, 0);
  const corners = (area < 0 ? [...points].reverse() : [...points]).map(([x, y]) => [x, y] as [number, number]);
  const steps = smooth ? 10 : 6;
  return corners.flatMap((here, index) => {
    const [before, next, after] = [-1, 1, 2].map((offset) => corners[(index + offset + corners.length) % corners.length]);
    return Array.from({ length: steps }, (_, step) => {
      const t = step / steps;
      const value = (axis: 0 | 1) => smooth
        ? 0.5 * (2 * here[axis] + (next[axis] - before[axis]) * t + (2 * before[axis] - 5 * here[axis] + 4 * next[axis] - after[axis]) * t ** 2 + (3 * here[axis] - before[axis] - 3 * next[axis] + after[axis]) * t ** 3)
        : here[axis] + (next[axis] - here[axis]) * t;
      return [value(0), value(1)] as [number, number];
    });
  });
}

const FLAT_FACE = 0.88;

/** How far a silhouette's face has risen, from 0 at its outline to 1 at its middle. */
function rise(face: Front["face"], share: number): number {
  if (face === "peak") return share;
  if (face === "round") return Math.sqrt(1 - (1 - share) ** 2);
  return Math.min(1, share / (1 - FLAT_FACE));
}

/** A silhouette with thickness: loops shrinking to the middle on both sides. */
function crest(solid: Solid, inset = 0, flip = false): Mesh {
  const front = solid.front!;
  const loop = outlineOf(front);
  const [w, h, d] = [solid.w, solid.h, depthOf(solid)];
  const [sx, sy] = [(w - 2 * inset) / w, (h - 2 * inset) / h];
  const deep = d / 2 - inset;
  const rim = Math.min(1, front.rim ?? 0.5);
  const steps = front.face === "round" ? 12 : front.face === "peak" ? 6 : 8;
  const shares = front.face === "peak" || front.face === "round"
    ? Array.from({ length: steps }, (_, index) => index / steps)
    : [0, 0.015, 0.03, 0.05, 0.075, 0.1, 1 - FLAT_FACE, 0.5];
  const positions: number[] = [];
  const indices: number[] = [];
  const count = loop.length;
  const add = (share: number, side: 1 | -1) => {
    const z = side * deep * (rim + (1 - rim) * rise(front.face, share));
    loop.forEach(([x, y]) => positions.push(x * w * sx * (1 - share), h / 2 + (y - 0.5) * h * sy * (1 - share), z));
  };
  shares.slice().reverse().forEach((share) => add(share, -1));
  shares.forEach((share) => add(share, 1));
  const face = (a: number, b: number, c: number) => indices.push(...(flip ? [a, c, b] : [a, b, c]));
  const loops = shares.length * 2;
  for (let level = 0; level + 1 < loops; level += 1) {
    for (let index = 0; index < count; index += 1) {
      const next = (index + 1) % count;
      const [a, b, c, e] = [level * count + index, level * count + next, (level + 1) * count + next, (level + 1) * count + index];
      face(a, b, c);
      face(a, c, e);
    }
  }
  for (const [level, side] of [[0, -1], [loops - 1, 1]] as const) {
    const middle = positions.length / 3;
    positions.push(0, h / 2, side * deep);
    for (let index = 0; index < count; index += 1) {
      const [a, b] = [level * count + index, level * count + ((index + 1) % count)];
      if (side > 0) face(middle, a, b);
      else face(middle, b, a);
    }
  }
  return { positions, indices };
}

const TUBE_SIDES = 24;

/** A tube along a smooth curve through its points, with rounded ends. */
function sweep(path: readonly PathPoint[]): Mesh {
  const at = path.map(([x, y, r, d, z]) => [x, y, r, d ?? r, z ?? 0]);
  const spots: number[][] = [];
  at.slice(0, -1).forEach((here, index) => {
    const [before, next, after] = [at[Math.max(0, index - 1)], at[index + 1], at[Math.min(at.length - 1, index + 2)]];
    for (let step = 0; step < 10; step += 1) {
      const t = step / 10;
      spots.push(here.map((value, axis) => 0.5 * (2 * value + (next[axis] - before[axis]) * t + (2 * before[axis] - 5 * value + 4 * next[axis] - after[axis]) * t ** 2 + (3 * value - before[axis] - 3 * next[axis] + after[axis]) * t ** 3)));
    }
  });
  spots.push(at[at.length - 1]);
  const positions: number[] = [];
  const indices: number[] = [];
  type Vector = [number, number, number];
  const unit = ([x, y, z]: Vector): Vector => { const size = Math.hypot(x, y, z) || 1; return [x / size, y / size, z / size]; };
  const loop = ([x, y, r, d, z]: number[], toward: Vector, wide: Vector, size: number, along: number) => {
    const deep: Vector = [toward[1] * wide[2] - toward[2] * wide[1], toward[2] * wide[0] - toward[0] * wide[2], toward[0] * wide[1] - toward[1] * wide[0]];
    for (let index = 0; index < TUBE_SIDES; index += 1) {
      const angle = (index / TUBE_SIDES) * Math.PI * 2;
      const [across, out] = [Math.max(0.02, r) * size * Math.cos(angle), Math.max(0.02, d) * size * Math.sin(angle)];
      positions.push(...([x, y, z] as const).map((value, axis) => value + wide[axis] * across + deep[axis] * out + toward[axis] * along));
    }
  };
  let loops = 0;
  let wide: Vector | null = null;
  spots.forEach((spot, index) => {
    const [before, after] = [spots[Math.max(0, index - 1)], spots[Math.min(spots.length - 1, index + 1)]];
    const toward = unit([after[0] - before[0], after[1] - before[1], after[4] - before[4]]);
    // Carry the last loop's direction along the curve, so a tube that turns toward the viewer does not twist.
    const last: Vector = wide ?? (Math.hypot(toward[0], toward[1]) > 0.05 ? [-toward[1], toward[0], 0] : [0, 1, 0]);
    const lean = last[0] * toward[0] + last[1] * toward[1] + last[2] * toward[2];
    const across = unit([last[0] - toward[0] * lean, last[1] - toward[1] * lean, last[2] - toward[2] * lean]);
    wide = across;
    const cap = Math.min(spot[2], spot[3]) * 0.6;
    const ends = index === 0 ? [[0, -1], [0.5, -0.87], [0.87, -0.5]] : [];
    for (const [size, out] of ends) { loop(spot, toward, across, size, out * cap); loops += 1; }
    loop(spot, toward, across, 1, 0);
    loops += 1;
    if (index === spots.length - 1) for (const [size, out] of [[0.87, 0.5], [0.5, 0.87], [0, 1]]) { loop(spot, toward, across, size, out * cap); loops += 1; }
  });
  for (let level = 0; level + 1 < loops; level += 1) {
    for (let index = 0; index < TUBE_SIDES; index += 1) {
      const next = (index + 1) % TUBE_SIDES;
      const [a, b, c, d] = [level * TUBE_SIDES + index, level * TUBE_SIDES + next, (level + 1) * TUBE_SIDES + next, (level + 1) * TUBE_SIDES + index];
      indices.push(a, b, c, a, c, d);
    }
  }
  return { positions, indices };
}

/** Closes a stack of outlines into a solid with a flat bottom and top. */
function loft(solid: Solid, levels: readonly Ring[], flip = false): Mesh {
  const positions: number[] = [];
  const indices: number[] = [];
  const height = solid.h || 1;
  levels.forEach((ring) => {
    const turn = ((solid.twist ?? 0) * Math.PI * (ring.y / height)) / 180;
    section(solid, ring).forEach(([x, z]) => positions.push(x * Math.cos(turn) - z * Math.sin(turn), ring.y, x * Math.sin(turn) + z * Math.cos(turn)));
  });
  const face = (a: number, b: number, c: number) => (flip ? indices.push(a, b, c) : indices.push(a, c, b));
  for (let level = 0; level + 1 < levels.length; level += 1) {
    for (let index = 0; index < RING_POINTS; index += 1) {
      const next = (index + 1) % RING_POINTS;
      const [a, b, c, d] = [level * RING_POINTS + index, level * RING_POINTS + next, (level + 1) * RING_POINTS + next, (level + 1) * RING_POINTS + index];
      face(a, b, c);
      face(a, c, d);
    }
  }
  for (const [level, top] of [[0, false], [levels.length - 1, true]] as const) {
    const middle = positions.length / 3;
    positions.push(0, levels[level].y, 0);
    for (let index = 0; index < RING_POINTS; index += 1) {
      const [a, b] = [level * RING_POINTS + index, level * RING_POINTS + ((index + 1) % RING_POINTS)];
      if (top) face(middle, a, b);
      else face(middle, b, a);
    }
  }
  return { positions, indices };
}

export function solidMesh(solid: Solid): Mesh {
  if (solid.path) return sweep(solid.path);
  if (solid.front) return crest(solid);
  if (solid.facets) return gem(solid);
  return loft(solid, rings(solid));
}

const WALL = 3;
const BASE = 8;
const TUBE = 2.6;

function cavityRings(body: BottleSpec["body"], top: number, squeeze: number): Ring[] {
  const { wall = WALL, base = BASE } = body;
  const outer = rings({ ...body, ribs: undefined });
  const level = (y: number): Ring => {
    const above = outer.findIndex((ring) => ring.y >= y);
    if (above <= 0) return outer[Math.max(0, above)];
    const [low, high] = [outer[above - 1], outer[above]];
    const t = high.y > low.y ? (y - low.y) / (high.y - low.y) : 0;
    const between = (key: "w" | "d" | "r") => low[key] + (high[key] - low[key]) * t;
    return { y, w: between("w"), d: between("d"), r: between("r") };
  };
  const from = base + squeeze;
  const corner = Math.min(4, (top - from) / 3);
  const heights = new Set<number>([top]);
  for (let step = 0; step <= 6; step += 1) heights.add(from + corner * (1 - Math.cos((step / 6) * (Math.PI / 2))));
  for (const ring of outer) if (ring.y > from + corner && ring.y < top) heights.add(ring.y);
  return [...heights].sort((a, b) => a - b).map((y) => {
    const { w, d, r } = level(y);
    const rounding = y < from + corner ? corner - Math.sqrt(Math.max(0, corner ** 2 - (from + corner - y) ** 2)) : 0;
    const cut = 2 * (wall + squeeze + rounding);
    return { y, w: Math.max(0.5, w - cut), d: Math.max(0.5, d - cut), r: Math.max(0.4, Math.min(r - wall - squeeze, (w - cut) / 2, (d - cut) / 2)) };
  });
}

/** Where the hollow inside ends: just under the shoulder. */
function cavityTop(body: BottleSpec["body"]): number {
  return body.h - (body.wall ?? WALL);
}

/** The hollow inside a glass body, facing inward. */
export function cavityMesh(body: BottleSpec["body"]): Mesh {
  if (body.front) return crest(body, body.wall ?? WALL, true);
  return loft(body, cavityRings(body, cavityTop(body), 0), true);
}

/** The liquid: the hollow filled to a level, a hair smaller than the glass around it. */
export function liquidMesh(body: BottleSpec["body"], fill: number): Mesh {
  if (body.front) return crest(body, (body.wall ?? WALL) + 0.15);
  const base = body.base ?? BASE;
  const top = base + (cavityTop(body) - base) * Math.max(0.02, Math.min(0.985, fill));
  return loft(body, cavityRings(body, top, 0.15));
}

/** The same for a silhouette: how near the point is to the middle decides how far the face has risen there. */
function onCrest(solid: Solid, x: number, y: number): number | null {
  const loop = outlineOf(solid.front!);
  const [px, py] = [x / solid.w, y / solid.h - 0.5];
  const angle = Math.atan2(py, px);
  let edge = 0;
  loop.forEach(([ax, ay], index) => {
    const [bx, by] = loop[(index + 1) % loop.length];
    const [cx, cy, dx, dy] = [ax, ay - 0.5, bx - ax, by - ay];
    const across = Math.cos(angle) * dy - Math.sin(angle) * dx;
    if (Math.abs(across) < 1e-9) return;
    const reach = (cx * dy - cy * dx) / across;
    const along = (cx * Math.sin(angle) - cy * Math.cos(angle)) / across;
    if (reach > 0 && along >= -1e-6 && along <= 1 + 1e-6) edge = Math.max(edge, reach);
  });
  const share = edge ? 1 - Math.hypot(px, py) / edge : 0;
  if (share < 0) return null;
  const rim = Math.min(1, solid.front!.rim ?? 0.5);
  return (depthOf(solid) / 2) * (rim + (1 - rim) * rise(solid.front!.face, share));
}

/** How far the front of a solid stands out at a point on its face. Null beyond its edge. */
export function frontAt(solid: Solid, levels: readonly Ring[], x: number, y: number): number | null {
  if (solid.front) return onCrest(solid, x, y);
  const above = levels.findIndex((ring) => ring.y >= y);
  if (above < 0) return null;
  const [low, high] = [levels[Math.max(0, above - 1)], levels[above]];
  const t = high.y > low.y ? (y - low.y) / (high.y - low.y) : 0;
  const [w, d, r] = (["w", "d", "r"] as const).map((key) => low[key] + (high[key] - low[key]) * t);
  const side = Math.abs(x);
  if (side > w / 2) return null;
  if (solid.edge === "oval") return (d / 2) * Math.sqrt(Math.max(0, 1 - ((2 * x) / w) ** 2));
  const flat = w / 2 - r;
  if (side <= flat || r <= 0) return d / 2;
  return solid.cut ? d / 2 - (side - flat) : d / 2 - r + Math.sqrt(Math.max(0, r ** 2 - (side - flat) ** 2));
}

export type ArtMesh = Mesh & { uvs: number[] };

/** The sheet the front art is printed on: it follows the body and covers its whole face. */
export function artMesh(body: BottleSpec["body"], columns = 56, rows = 72, lift = 0.12): ArtMesh {
  const levels = rings({ ...body, ribs: undefined });
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const seen: boolean[] = [];
  for (let row = 0; row <= rows; row += 1) {
    for (let column = 0; column <= columns; column += 1) {
      const [u, v] = [column / columns, row / rows];
      const [x, y] = [(u - 0.5) * body.w, v * body.h];
      const z = frontAt(body, levels, x, y);
      positions.push(x, y, (z ?? 0) + lift);
      uvs.push(u, v);
      seen.push(z !== null);
    }
  }
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const a = row * (columns + 1) + column;
      const corners = [a, a + 1, a + columns + 2, a + columns + 1];
      if (corners.every((corner) => seen[corner])) indices.push(corners[0], corners[1], corners[2], corners[0], corners[2], corners[3]);
    }
  }
  return { positions, uvs, indices };
}

function placed(mesh: Mesh, part: Pick<Part, "at" | "tilt">): Mesh {
  const [ax, ay, az] = (part.tilt ?? [0, 0, 0]).map((angle) => (angle * Math.PI) / 180);
  const positions: number[] = [];
  for (let index = 0; index < mesh.positions.length; index += 3) {
    let [x, y, z] = mesh.positions.slice(index, index + 3);
    [y, z] = [y * Math.cos(ax) - z * Math.sin(ax), y * Math.sin(ax) + z * Math.cos(ax)];
    [x, z] = [x * Math.cos(ay) + z * Math.sin(ay), -x * Math.sin(ay) + z * Math.cos(ay)];
    [x, y] = [x * Math.cos(az) - y * Math.sin(az), x * Math.sin(az) + y * Math.cos(az)];
    positions.push(x + part.at[0], y + part.at[1], z + part.at[2]);
  }
  return { positions, indices: mesh.indices };
}

export type Piece = { role: "body" | "cavity" | "liquid" | "tube" | "solid" | "art"; paint: Paint; mesh: Mesh | ArtMesh };

export function seeThrough(paint: Paint): boolean {
  return (paint.finish === "glass" || paint.finish === "frost") && (paint.depth ?? 0) < 1;
}

/** Everything a bottle is made of, standing on y = 0 in millimetres. */
export function pieces(spec: BottleSpec): Piece[] {
  const { body, liquid, stack, parts = [], art = [] } = spec;
  const out: Piece[] = [{ role: "body", paint: body.paint, mesh: solidMesh(body) }];
  if (seeThrough(body.paint)) {
    out.push({ role: "cavity", paint: body.paint, mesh: cavityMesh(body) });
    if (liquid) out.push({ role: "liquid", paint: { color: liquid.color, finish: "glass" }, mesh: liquidMesh(body, liquid.fill ?? 0.9) });
    if (stack.length) {
      const base = body.base ?? BASE;
      const tube = { w: TUBE, h: body.h - base - 1, paint: { color: "#f4f4ef", finish: "plastic" } } satisfies Solid;
      out.push({ role: "tube", paint: tube.paint, mesh: placed(solidMesh(tube), { at: [0, base + 1, 0] }) });
    }
  }
  let top = body.h;
  for (const solid of stack) {
    out.push({ role: "solid", paint: solid.paint, mesh: placed(solidMesh(solid), { at: [0, top, 0] }) });
    top += solid.h;
  }
  for (const part of parts) out.push({ role: "solid", paint: part.paint, mesh: placed(solidMesh(part), part) });
  if (art.length) out.push({ role: "art", paint: { color: "#ffffff", finish: "plastic" }, mesh: artMesh(body, undefined, undefined, spec.lift) });
  return out;
}

/** The whole bottle's height, cap included. */
export function heightOf(spec: BottleSpec): number {
  return spec.body.h + spec.stack.reduce((sum, solid) => sum + solid.h, 0);
}
