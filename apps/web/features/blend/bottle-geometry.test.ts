import { describe, expect, it } from "vitest";
import {
  BOTTLE,
  TiltedCavity,
  GRAVITY,
  MAX_LIQUID_Y,
  cavityRadiusAt,
  glassProfile,
  heightForVolume,
  innerProfile,
  liquidLevel,
  liquidProfile,
  outerProfile,
  sloshFrequency,
  volumeTable,
} from "./bottle-geometry";

describe("round bottle geometry", () => {
  it("spins a closed glass solid: up the outside, down the inside, both ending on the axis", () => {
    const glass = glassProfile();
    // The underside is hollowed: it stands on a ring, clear of the surface in the middle.
    expect(glass[0]).toEqual([0, BOTTLE.base + BOTTLE.punt]);
    expect(Math.min(...glass.map(([, y]) => y))).toBeCloseTo(BOTTLE.base, 9);
    expect(glass[glass.length - 1]).toEqual([0, BOTTLE.floor]);
    expect(glass.every(([r]) => r >= 0 && r <= BOTTLE.radius + 1e-9)).toBe(true);
  });

  it("keeps the cavity inside the glass with a heavy base", () => {
    const outerMax = Math.max(...outerProfile().map(([r]) => r));
    const innerMax = Math.max(...innerProfile().map(([r]) => r));
    expect(outerMax).toBeCloseTo(BOTTLE.radius, 6);
    expect(innerMax).toBeCloseTo(BOTTLE.radius - BOTTLE.wall, 6);
    expect(BOTTLE.floor - BOTTLE.base).toBeGreaterThan(0.3);
  });

  it("is round in the body and narrows through the shoulder to the neck", () => {
    expect(cavityRadiusAt(0)).toBeCloseTo(BOTTLE.radius - BOTTLE.wall, 6);
    expect(cavityRadiusAt(0.85)).toBeLessThan(cavityRadiusAt(0.5));
    expect(cavityRadiusAt(BOTTLE.lip - 0.01)).toBeCloseTo(BOTTLE.innerNeckRadius, 6);
    expect(cavityRadiusAt(BOTTLE.floor - 0.1)).toBe(0);
  });

  it("insets the liquid inside the cavity and closes it on the axis", () => {
    const liquid = liquidProfile();
    expect(liquid[0][0]).toBe(0);
    expect(liquid[liquid.length - 1][0]).toBe(0);
    for (const [r, y] of liquid.slice(1, -1)) expect(r).toBeLessThanOrEqual(cavityRadiusAt(y) + 1e-9);
  });
});

describe("liquid volume", () => {
  const table = volumeTable();

  it("matches a cylinder's volume in the straight body", () => {
    const r = BOTTLE.radius - BOTTLE.wall;
    const low = heightForVolume(table, 0) + 0.3;
    const high = low + 0.4;
    const index = (h: number) => Math.round((h / (MAX_LIQUID_Y - BOTTLE.floor)) * 400);
    const slab = table.volumes[index(high)] - table.volumes[index(low)];
    expect(slab).toBeCloseTo(Math.PI * r * r * 0.4, 2);
  });

  it("turns volume into height and back", () => {
    const full = table.volumes[table.volumes.length - 1];
    expect(heightForVolume(table, 0)).toBe(0);
    expect(heightForVolume(table, full * 2)).toBeCloseTo(MAX_LIQUID_Y - BOTTLE.floor, 6);
    const half = heightForVolume(table, full / 2);
    expect(half).toBeGreaterThan(0);
    expect(half).toBeLessThan(MAX_LIQUID_Y - BOTTLE.floor);
  });

  it("is empty with nothing chosen, and rises with the fill", () => {
    expect(liquidLevel(table, 0)).toBe(0);
    expect(liquidLevel(table, 0.85)).toBeGreaterThan(liquidLevel(table, 0.4));
    expect(liquidLevel(table, 0.4)).toBeGreaterThan(0);
  });

  it("keeps the same amount of liquid however the bottle leans", () => {
    const cavity = new TiltedCavity();
    for (const fill of [0.4, 0.85]) {
      const upright = liquidLevel(table, fill);
      const volume = cavity.volumeBelow(upright, 0);
      for (const tilt of [0.05, 0.12, 0.25]) {
        expect(Math.abs(cavity.volumeBelow(cavity.heightFor(upright, tilt), tilt) / volume - 1)).toBeLessThan(0.005);
      }
    }
  });
});

describe("slosh frequency", () => {
  it("follows the first sloshing mode of a round tank", () => {
    const radius = BOTTLE.radius - BOTTLE.wall;
    const omega = sloshFrequency(radius, 1);
    const expected = Math.sqrt(((GRAVITY * 1.8412) / radius) * Math.tanh((1.8412 * 1) / radius));
    expect(omega).toBeCloseTo(expected, 9);
    // A small perfume bottle rings a few times a second.
    expect(omega / (2 * Math.PI)).toBeGreaterThan(2);
    expect(omega / (2 * Math.PI)).toBeLessThan(6);
    // Shallow liquid sloshes more slowly.
    expect(sloshFrequency(radius, 0.1)).toBeLessThan(omega);
  });
});
