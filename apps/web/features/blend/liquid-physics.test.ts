import { describe, expect, it } from "vitest";
import { MAX_TILT, kickSlosh, restingSlosh, springTo, stepRipple, stepSlosh, surfaceNormal } from "./liquid-physics";

const G = 196.2;
const OMEGA = 22;

describe("liquid slosh", () => {
  it("settles at a slope of -a/g under steady acceleration, as a real free surface does", () => {
    const slosh = restingSlosh();
    for (let frame = 0; frame < 600; frame += 1) stepSlosh(slosh, 20, -10, 1 / 60, OMEGA, 0.2, G);
    expect(slosh.x).toBeCloseTo(-20 / G, 3);
    expect(slosh.z).toBeCloseTo(10 / G, 3);
  });

  it("rings after a jolt and dies away", () => {
    const slosh = restingSlosh();
    kickSlosh(slosh, 1, 0);
    let crossings = 0;
    let previous = 0;
    for (let frame = 0; frame < 60; frame += 1) {
      stepSlosh(slosh, 0, 0, 1 / 60, OMEGA, 0.045, G);
      if (Math.sign(slosh.x) !== Math.sign(previous) && previous !== 0) crossings += 1;
      previous = slosh.x;
    }
    expect(crossings).toBeGreaterThan(4);
    for (let frame = 0; frame < 1200; frame += 1) stepSlosh(slosh, 0, 0, 1 / 60, OMEGA, 0.045, G);
    expect(Math.abs(slosh.x)).toBeLessThan(1e-3);
  });

  it("stays stable at a low frame rate and never tips past the limit", () => {
    const slosh = restingSlosh();
    for (let frame = 0; frame < 30; frame += 1) stepSlosh(slosh, 4000, 0, 1 / 10, OMEGA, 0.045, G);
    expect(Number.isFinite(slosh.x)).toBe(true);
    expect(Math.hypot(slosh.x, slosh.z)).toBeLessThanOrEqual(MAX_TILT + 1e-9);
  });

  it("tips the surface normal downhill of the slope", () => {
    const [nx, ny, nz] = surfaceNormal({ x: -0.1, z: 0 });
    expect(nx).toBeGreaterThan(0);
    expect(nz).toBe(0);
    expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 9);
    expect(surfaceNormal({ x: 0, z: 0 })).toEqual([0, 1, 0]);
  });
});

describe("ripples and springs", () => {
  it("decays a ripple to rest", () => {
    const ripple = { amplitude: 0.03, phase: 0 };
    for (let frame = 0; frame < 300; frame += 1) stepRipple(ripple, 1 / 60);
    expect(ripple.amplitude).toBe(0);
    expect(ripple.phase).toBeGreaterThan(0);
  });

  it("eases a spring onto its target", () => {
    const state = { value: 0, velocity: 0 };
    for (let frame = 0; frame < 120; frame += 1) springTo(state, 1, 60, 14, 1 / 60);
    expect(state.value).toBeCloseTo(1, 3);
  });
});
