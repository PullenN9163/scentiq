import { describe, expect, it } from "vitest";
import { DEFAULT_MIST, MistSystem } from "./spray-mist";

function seeded(seed = 7) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

function live(system: MistSystem) {
  const out: number[] = [];
  for (let index = 0; index < system.capacity; index += 1) if (system.alphas[index] > 0) out.push(index);
  return out;
}

describe("spray mist", () => {
  it("emits one spritz over the burst and sends it along the nozzle direction", () => {
    const system = new MistSystem(2000, DEFAULT_MIST, seeded());
    system.spray({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 });
    for (let frame = 0; frame < 15; frame += 1) system.step(1 / 60);
    const droplets = live(system);
    expect(droplets.length).toBe(DEFAULT_MIST.perSpray);
    const meanX = droplets.reduce((sum, index) => sum + system.positions[index * 3], 0) / droplets.length;
    expect(meanX).toBeGreaterThan(0.3);
    // A narrow cone: far more forward travel than sideways.
    const meanZ = droplets.reduce((sum, index) => sum + Math.abs(system.positions[index * 3 + 2]), 0) / droplets.length;
    expect(meanZ).toBeLessThan(meanX * 0.4);
  });

  it("slows droplets with air drag and lets the cloud spread and fade", () => {
    const system = new MistSystem(2000, DEFAULT_MIST, seeded(3));
    system.spray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
    for (let frame = 0; frame < 12; frame += 1) system.step(1 / 60);
    const speed = (index: number) =>
      Math.hypot(system.velocities[index * 3], system.velocities[index * 3 + 1], system.velocities[index * 3 + 2]);
    const early = live(system).map(speed);
    const earlySize = Math.max(...live(system).map((index) => system.sizes[index]));
    for (let frame = 0; frame < 30; frame += 1) system.step(1 / 60);
    const later = live(system).map(speed);
    expect(Math.max(...later)).toBeLessThan(Math.max(...early) * 0.6);
    expect(Math.max(...live(system).map((index) => system.sizes[index]))).toBeGreaterThan(earlySize);
  });

  it("finishes cleanly, with no invalid sizes or opacities", () => {
    const system = new MistSystem(1500, DEFAULT_MIST, seeded(11));
    system.spray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, 0.5);
    let invalid = 0;
    for (let frame = 0; frame < 60 * 3; frame += 1) {
      system.step(1 / 30);
      for (let index = 0; index < system.capacity; index += 1) {
        const alpha = system.alphas[index];
        const size = system.sizes[index];
        if (!Number.isFinite(alpha) || alpha < 0 || !Number.isFinite(size)) invalid += 1;
      }
    }
    expect(invalid).toBe(0);
    expect(system.active).toBe(false);
  });
});
