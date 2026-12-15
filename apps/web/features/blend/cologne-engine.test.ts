import { describe, expect, it } from "vitest";
import { BottleRig, PumpSim } from "./cologne-engine";

/** Tap the pump every `period` seconds for `seconds`, holding each tap for ~80 ms, at 60 fps. */
function tap(period: number, seconds = 4, fps = 60) {
  const rig = new BottleRig();
  const pump = new PumpSim();
  const every = Math.max(1, Math.round(period * fps));
  let taps = 0;
  for (let frame = 0; frame < seconds * fps; frame += 1) {
    if (frame % every === 0) {
      rig.pressPump();
      rig.pointerDown(0, 0, (frame / fps) * 1000);
      taps += 1;
    }
    if (frame % every === Math.min(5, every - 1) || every === 1) rig.pointerUp();
    pump.step(1 / fps, rig, null);
  }
  // Let the last stroke finish.
  for (let frame = 0; frame < fps; frame += 1) pump.step(1 / fps, rig, null);
  return { rig, taps };
}

describe("spray pump", () => {
  it("sprays once for every press, however fast the taps come", () => {
    // Up to ~12 taps a second: faster than anyone can drum on a button.
    for (const period of [0.5, 0.2, 0.15, 0.1, 0.08]) {
      const { rig, taps } = tap(period);
      expect(rig.sprays).toBe(taps);
    }
  });

  it("never sticks down: after rapid tapping it springs back to rest", () => {
    const { rig } = tap(0.1);
    expect(rig.pumpTarget).toBe(0);
  });

  it("fires a scheduled spritz when a scent is added", () => {
    const rig = new BottleRig();
    const pump = new PumpSim();
    rig.autoSpray();
    for (let frame = 0; frame < 30; frame += 1) pump.step(1 / 60, rig, null);
    expect(rig.sprays).toBe(1);
    expect(rig.pumpTarget).toBe(0);
  });
});
