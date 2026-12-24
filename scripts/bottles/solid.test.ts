import { describe, expect, it } from "vitest";
import { artMesh, cavityMesh, frontAt, liquidMesh, type Mesh, pieces, rings, solidMesh } from "./solid.ts";
import type { BottleSpec, Paint, Solid } from "./spec.ts";

const paint: Paint = { color: "#ffffff", finish: "glass", depth: 0 };
const star = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((index) => {
  const [angle, reach] = [Math.PI / 2 + (index * Math.PI) / 5, index % 2 ? 0.22 : 0.5];
  return [Math.cos(angle) * reach, 0.5 + Math.sin(angle) * reach] as const;
});

const SHAPES: Record<string, Solid> = {
  box: { w: 60, d: 30, h: 90, edge: 4, foot: 2, shoulder: 4, paint },
  "cut box": { w: 60, d: 30, h: 90, edge: 6, cut: true, foot: 2, shoulder: 4, paint },
  cylinder: { w: 60, h: 90, foot: 2, shoulder: 9, paint },
  drop: { w: 60, d: 40, h: 90, edge: "oval", outline: [[[0, 0.5], [0.3, 1], [1, 0.3]]], paint },
  ledge: { w: 60, h: 90, outline: [[[0, 1], [0.5, 1]], [[0.5, 0.6], [1, 0.6]]], paint },
  ribbed: { w: 60, h: 90, ribs: { count: 12, depth: 1 }, paint },
  twisted: { w: 60, d: 40, h: 90, edge: 2, twist: 40, paint },
  gem: { w: 60, h: 60, facets: { sides: 8 }, outline: [[[0, 0.4], [0.5, 1], [1, 0.4]]], paint },
  "straight gem": { w: 60, h: 60, facets: { sides: 8, straight: true }, paint },
  star: { w: 90, d: 30, h: 90, front: { points: star, face: "peak", rim: 0.2 }, paint },
  heart: { w: 90, d: 30, h: 90, front: { points: [...star].reverse(), smooth: true, face: "round" }, paint },
  tube: { w: 90, h: 40, path: [[-40, 0, 5], [0, 30, 8, 6], [40, 0, 4]], paint },
};

/** Six times the volume enclosed: positive when the triangles face outward. */
function volume({ positions, indices }: Mesh): number {
  let total = 0;
  for (let index = 0; index < indices.length; index += 3) {
    const [a, b, c] = [0, 1, 2].map((offset) => positions.slice(indices[index + offset] * 3, indices[index + offset] * 3 + 3));
    total += a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  }
  return total;
}

/** Edges that do not have exactly one partner running the other way. */
function openEdges({ positions, indices }: Mesh): number {
  const key = (index: number) => positions.slice(index * 3, index * 3 + 3).map((value) => (Math.round(value * 1000) / 1000 + 0).toFixed(3)).join();
  const edges = new Map<string, number>();
  for (let index = 0; index < indices.length; index += 3) {
    const corners = [0, 1, 2].map((offset) => key(indices[index + offset]));
    if (new Set(corners).size < 3) continue;
    corners.forEach((corner, at) => {
      const next = corners[(at + 1) % 3];
      const [name, way] = corner < next ? [`${corner}|${next}`, 1] : [`${next}|${corner}`, -1];
      edges.set(name, (edges.get(name) ?? 0) + way);
    });
  }
  return [...edges.values()].filter((balance) => balance !== 0).length;
}

describe("bottle shapes", () => {
  it.each(Object.entries(SHAPES))("%s is closed, faces outward and has no broken points", (_, solid) => {
    const mesh = solidMesh(solid);
    expect(mesh.positions.every(Number.isFinite)).toBe(true);
    expect(volume(mesh)).toBeGreaterThan(0);
    expect(openEdges(mesh)).toBe(0);
  });

  it.each(["box", "drop", "star", "heart"])("the hollow in a glass %s faces inward and fits inside, with the liquid inside that", (name) => {
    const body = SHAPES[name];
    const [glass, hollow, liquid] = [solidMesh(body), cavityMesh(body), liquidMesh(body, 0.8)].map(volume);
    expect(hollow).toBeLessThan(0);
    expect(-hollow).toBeLessThan(glass);
    expect(liquid).toBeGreaterThan(0);
    expect(liquid).toBeLessThan(-hollow);
  });

  it("follows the front of a round body and stops at its edge", () => {
    const { cylinder } = SHAPES;
    const levels = rings(cylinder);
    expect(frontAt(cylinder, levels, 0, 40)).toBeCloseTo(30, 1);
    expect(frontAt(cylinder, levels, 24, 40)).toBeCloseTo(18, 1);
    expect(frontAt(cylinder, levels, 31, 40)).toBeNull();
    const sheet = artMesh(cylinder);
    expect(sheet.uvs.length / 2).toBe(sheet.positions.length / 3);
    expect(Math.max(...sheet.positions.filter((_, index) => index % 3 === 2))).toBeCloseTo(30.12, 1);
  });

  it("stacks the cap on the body, and leaves out what cannot be seen", () => {
    const spec: BottleSpec = { body: SHAPES.box, liquid: { color: "#ffcc88" }, stack: [{ w: 20, h: 10, paint }, { w: 30, h: 25, paint }], art: [] };
    expect(pieces(spec).map((piece) => piece.role)).toEqual(["body", "cavity", "liquid", "tube", "solid", "solid"]);
    const top = Math.max(...pieces(spec).flatMap((piece) => piece.mesh.positions.filter((_, index) => index % 3 === 1)));
    expect(top).toBeCloseTo(125);
    const solidBody = { ...spec, body: { ...SHAPES.box, paint: { color: "#111111", finish: "lacquer" } as const } };
    expect(pieces(solidBody).map((piece) => piece.role)).toEqual(["body", "solid", "solid"]);
  });
});
