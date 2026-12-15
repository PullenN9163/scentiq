import { describe, expect, it } from "vitest";
import { WaterSurface, springTo } from "./liquid-physics";

const G = 196.2;
const R = 0.6;
const C = 7;

function run(water: WaterSurface, seconds: number, ax = 0, az = 0, damping = 0.35, fps = 60) {
  for (let frame = 0; frame < seconds * fps; frame += 1) water.step(1 / fps, ax, az, G, C, damping);
}

describe("water surface", () => {
  it("settles at a slope of -a/g under steady acceleration, as real water does", () => {
    const water = new WaterSurface(R);
    run(water, 8, 20, -10, 2);
    const slopeX = (water.heightAt(0.3, 0) - water.heightAt(-0.3, 0)) / 0.6;
    const slopeZ = (water.heightAt(0, 0.3) - water.heightAt(0, -0.3)) / 0.6;
    expect(slopeX).toBeCloseTo(-20 / G, 2);
    expect(slopeZ).toBeCloseTo(10 / G, 2);
  });

  it("never creates or loses water", () => {
    const water = new WaterSurface(R);
    water.impulse(0.2, -0.1, 0.08);
    water.push(1.5, -0.7);
    run(water, 3, 40, 0);
    expect(Math.abs(water.mean())).toBeLessThan(1e-5);
  });

  it("sends a ring out from a drop, which reaches the glass and then dies away", () => {
    const water = new WaterSurface(R);
    water.impulse(0, 0, 0.06, 0.08);
    const before = water.heightAt(0.45, 0);
    run(water, 0.06);
    expect(Math.abs(water.heightAt(0.45, 0) - before)).toBeGreaterThan(1e-3);
    const early = water.energy(G);
    run(water, 12);
    expect(water.energy(G)).toBeLessThan(early * 0.05);
  });

  it("sloshes back and forth after a shove, like water rather than syrup", () => {
    const water = new WaterSurface(R);
    water.push(2, 0);
    let crossings = 0;
    let previous = 0;
    for (let frame = 0; frame < 120; frame += 1) {
      water.step(1 / 60, 0, 0, G, C, 0.35);
      const tilt = water.heightAt(0.4, 0) - water.heightAt(-0.4, 0);
      if (previous !== 0 && Math.sign(tilt) !== Math.sign(previous)) crossings += 1;
      previous = tilt;
    }
    expect(crossings).toBeGreaterThanOrEqual(4);
  });

  it("stays stable at a low frame rate and keeps heights bounded", () => {
    const water = new WaterSurface(R);
    for (let frame = 0; frame < 40; frame += 1) water.step(1 / 8, 3000, -2000, G, C, 0.35);
    const heights = Array.from(water.eta);
    expect(heights.every(Number.isFinite)).toBe(true);
    expect(Math.max(...heights.map(Math.abs))).toBeLessThanOrEqual(0.42 + 1e-6);
  });

  it("calms down after a burst of sprays, whatever the frame rate", () => {
    // Smoothing applied out of step with the waves once grew grid-sized ripples until they
    // filled the surface as spikes; it must only ever take energy away.
    for (const fps of [30, 60, 120]) {
      const water = new WaterSurface(R);
      for (let frame = 0; frame < fps * 3; frame += 1) {
        if (frame % Math.round(fps / 15) === 0) {
          water.push(Math.sin(frame / 10) * 0.5, Math.cos(frame / 10) * 0.5);
          water.impulse(0, 0, -0.035, 0.1);
        }
        water.step(1 / fps, 0, 0, G, C, 0.22, 0.55, 0.05);
      }
      for (let frame = 0; frame < fps * 6; frame += 1) water.step(1 / fps, 0, 0, G, C, 0.22, 0.55, 0.05);
      expect(Math.max(...Array.from(water.eta).map(Math.abs))).toBeLessThan(0.05);
    }
  });

  it("writes a texture whose edge cells copy the water inside", () => {
    const water = new WaterSurface(R, 20);
    water.impulse(0.3, 0, 0.05);
    const out = new Float32Array(20 * 20 * 4);
    water.writeTexture(out);
    const corner = out[0];
    expect(water.wet[0]).toBe(0);
    expect(Number.isFinite(corner)).toBe(true);
    expect(out[3]).toBe(1);
  });
});

describe("springs", () => {
  it("eases a spring onto its target", () => {
    const state = { value: 0, velocity: 0 };
    for (let frame = 0; frame < 120; frame += 1) springTo(state, 1, 60, 14, 1 / 60);
    expect(state.value).toBeCloseTo(1, 3);
  });
});
