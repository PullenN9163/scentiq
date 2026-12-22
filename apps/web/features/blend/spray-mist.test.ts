import { describe, expect, it } from "vitest";

import { SprayController } from "./spray-control";
import { DEFAULT_MIST, MIST_CAPACITY, MistSystem, type Vec3 } from "./spray-mist";
import { seeded } from "./test-random";

const ORIGIN: Vec3 = { x: 0, y: 0, z: 0 };
const FORWARD: Vec3 = { x: 1, y: 0, z: 0 };
const mean = (count: number, of: (index: number) => number) => Array.from({ length: count }, (_, index) => of(index)).reduce((a, b) => a + b, 0) / count;

describe("spray mist", () => {
  it("sends a narrow cone along the nozzle's direction", () => {
    const system = new MistSystem(2000, DEFAULT_MIST, seeded());
    system.emit(900, ORIGIN, ORIGIN, FORWARD, 1 / 60);
    for (let frame = 0; frame < 15; frame += 1) system.step(1 / 60);
    expect(system.live).toBe(900);
    const along = mean(system.live, (index) => system.positions[index * 3]);
    expect(along).toBeGreaterThan(0.4);
    expect(mean(system.live, (index) => Math.abs(system.positions[index * 3 + 2]))).toBeLessThan(along * 0.3);
  });

  it("slows in the air, spreads and fades, then clears completely", () => {
    const system = new MistSystem(2000, DEFAULT_MIST, seeded(3));
    system.emit(600, ORIGIN, ORIGIN, FORWARD, 1 / 60);
    const fastest = () => Math.max(...Array.from({ length: system.live }, (_, index) => Math.hypot(...system.velocities.slice(index * 3, index * 3 + 3))));
    const widest = () => Math.max(...system.sizes.slice(0, system.live));
    const [speed, size] = [fastest(), widest()];
    for (let frame = 0; frame < 30; frame += 1) system.step(1 / 60);
    expect(fastest()).toBeLessThan(speed * 0.5);
    expect(widest()).toBeGreaterThan(size);
    for (let frame = 0; frame < 150; frame += 1) system.step(1 / 60);
    expect(system.active).toBe(false);
  });

  it("lays droplets along the path of a moving nozzle instead of in one clump", () => {
    const system = new MistSystem(500, { ...DEFAULT_MIST, speed: [0, 0] }, seeded());
    system.emit(200, ORIGIN, { x: 0, y: 0, z: 1 }, FORWARD, 1 / 60);
    const z = Array.from({ length: 200 }, (_, index) => system.positions[index * 3 + 2]).sort((a, b) => a - b);
    expect(z[0]).toBeLessThan(0.05);
    expect(z[199]).toBeGreaterThan(0.95);
    expect(Math.max(...z.slice(1).map((value, index) => value - z[index]))).toBeLessThan(0.05);
  });

  it.each([30, 60, 120])("holds steady for 30 seconds at %i fps without filling up or going bad", (fps) => {
    const spray = new SprayController();
    const system = new MistSystem(MIST_CAPACITY, DEFAULT_MIST, seeded(11));
    spray.press("p");
    const counts: number[] = [];
    let bad = 0;
    for (let frame = 0; frame < 30 * fps; frame += 1) {
      system.step(1 / fps);
      system.emit(spray.step(1 / fps), ORIGIN, ORIGIN, FORWARD, 1 / fps);
      if (frame % fps) continue;
      counts.push(system.live);
      for (let index = 0; index < system.live * 3; index += 1) if (!Number.isFinite(system.positions[index]) || !Number.isFinite(system.velocities[index])) bad += 1;
      for (let index = 0; index < system.live; index += 1) if (!(system.alphas[index] >= 0) || !(system.sizes[index] > 0)) bad += 1;
    }
    expect(bad).toBe(0);
    const settled = counts.slice(5);
    expect(Math.max(...settled) / Math.min(...settled)).toBeLessThan(1.12);
    expect(Math.max(...settled)).toBeLessThan(MIST_CAPACITY * 0.6);
    spray.release("p");
    for (let frame = 0; frame < 3 * fps; frame += 1) {
      system.step(1 / fps);
      system.emit(spray.step(1 / fps), ORIGIN, ORIGIN, FORWARD, 1 / fps);
    }
    expect(system.live).toBe(0);
  });

  it("thins out gradually when crowded and never recycles a droplet in flight", () => {
    const system = new MistSystem(1000, DEFAULT_MIST, seeded());
    system.emit(500, ORIGIN, ORIGIN, FORWARD, 0);
    const before = system.seeds.slice(0, 500);
    for (let burst = 0; burst < 10; burst += 1) system.emit(500, ORIGIN, ORIGIN, FORWARD, 0);
    expect(system.live).toBeLessThanOrEqual(1000);
    expect(system.seeds.slice(0, 500)).toEqual(before);
  });
});
