import { describe, expect, it } from "vitest";

import { FrameWatch, QUALITY, startingQuality } from "./quality";

describe("quality", () => {
  it("starts lighter on lighter devices", () => {
    expect(startingQuality({ cores: 12, memory: 8, coarse: false })).toBe(0);
    expect(startingQuality({ cores: 8, memory: 8, coarse: true })).toBe(1);
    expect(startingQuality({ cores: 2, memory: 8, coarse: false })).toBe(2);
    // Safari reports no memory.
    expect(startingQuality({ cores: 8, coarse: false })).toBe(0);
    for (let level = 1; level < QUALITY.length; level += 1) expect(QUALITY[level].resolution).toBeLessThan(QUALITY[level - 1].resolution);
  });

  it("steps down only after a sustained run of slow frames", () => {
    const smooth = new FrameWatch();
    expect(Array.from({ length: 600 }, (_, frame) => smooth.frame(frame % 90 === 0 ? 0.12 : 1 / 60)).some(Boolean)).toBe(false);
    const heavy = new FrameWatch();
    const at = Array.from({ length: 300 }, () => heavy.frame(1 / 22)).indexOf(true);
    expect(at).toBeGreaterThan(40);
    expect(at).toBeLessThan(150);
  });

  it("steps down when every frame is as long as a pause, but not for a pause now and then", () => {
    const stuck = new FrameWatch();
    expect(Array.from({ length: 12 }, () => stuck.frame(1.2)).indexOf(true)).toBe(4);
    const paused = new FrameWatch();
    expect(Array.from({ length: 300 }, (_, frame) => paused.frame(frame % 10 === 0 ? 3 : 1 / 60)).some(Boolean)).toBe(false);
  });
});
