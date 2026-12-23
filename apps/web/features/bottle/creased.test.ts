import { describe, expect, it } from "vitest";

import { creased } from "./creased";
import { solidMesh } from "./solid";

const paint = { color: "#ffffff", finish: "plastic" } as const;

describe("creased", () => {
  it("keeps the faces of a box flat", () => {
    const { positions, normals } = creased(solidMesh({ w: 20, h: 30, d: 20, edge: 0, foot: 0, shoulder: 0, paint }));
    let flat = 0;
    for (let at = 0; at < normals.length; at += 3) {
      expect(Math.hypot(normals[at], normals[at + 1], normals[at + 2])).toBeCloseTo(1, 4);
      if (Math.max(...[0, 1, 2].map((axis) => Math.abs(normals[at + axis]))) > 0.99) flat += 1;
    }
    expect(flat / (positions.length / 3)).toBeGreaterThan(0.8);
  });

  it("shades a cylinder smoothly all the way round, with normals pointing out", () => {
    const { positions, normals } = creased(solidMesh({ w: 40, h: 60, paint }));
    for (let at = 0; at < normals.length; at += 3) {
      const [x, y, z] = [positions[at], positions[at + 1], positions[at + 2]];
      if (y < 10 || y > 50) continue;
      expect((normals[at] * x + normals[at + 2] * z) / Math.hypot(x, z)).toBeGreaterThan(0.99);
    }
  });
});
