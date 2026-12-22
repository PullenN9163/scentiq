import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SPRAY, SprayController } from "./spray-control";

const RATES = [30, 60, 120] as const;

/** Steps a controller at a frame rate, noting what left the nozzle in each frame. */
function run(fps: number) {
  const spray = new SprayController();
  const frames: number[] = [];
  return {
    spray,
    frames,
    advance(seconds: number) {
      const from = frames.length;
      for (let frame = 0; frame < Math.round(seconds * fps); frame += 1) frames.push(spray.step(1 / fps));
      return frames.slice(from);
    },
  };
}
const total = (frames: readonly number[]) => frames.reduce((sum, count) => sum + count, 0);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("one tap", () => {
  it.each(RATES)("gives one compact plume and nothing more at %i fps", (fps) => {
    const env = run(fps);
    env.spray.press("p");
    env.advance(0.07);
    env.spray.release("p");
    env.advance(0.4);
    expect(Math.abs(total(env.frames) - SPRAY.plumeDroplets)).toBeLessThanOrEqual(SPRAY.plumeDroplets * 0.02);
    expect(total(env.advance(5))).toBe(0);
    expect(env.spray.strokes).toBe(1);
    expect(env.spray.active).toBe(false);
  });

  it("completes the stroke even when the finger lifts within the same frame", () => {
    const env = run(60);
    env.spray.press("p");
    env.spray.release("p");
    let deepest = 0;
    for (let frame = 0; frame < 30; frame += 1) {
      env.frames.push(env.spray.step(1 / 60));
      deepest = Math.max(deepest, env.spray.travel);
    }
    expect(deepest).toBeGreaterThan(0.75);
    expect(total(env.frames)).toBeGreaterThan(SPRAY.plumeDroplets * 0.97);
    expect(env.spray.travel).toBe(0);
  });

  it("goes down in 70 to 100 ms and springs back in 120 to 250 ms", () => {
    const env = run(480);
    env.spray.press("p");
    while (env.spray.travel < 0.985) env.advance(1 / 480);
    const down = env.frames.length / 480;
    expect(down).toBeGreaterThan(0.06);
    expect(down).toBeLessThanOrEqual(0.1);
    env.spray.release("p");
    const from = env.frames.length;
    while (env.spray.travel !== 0) env.advance(1 / 480);
    const up = (env.frames.length - from) / 480;
    expect(up).toBeGreaterThan(0.12);
    expect(up).toBeLessThan(0.25);
  });

  it("counts one stroke for every rapid tap", () => {
    const env = run(60);
    for (let tap = 0; tap < 20; tap += 1) {
      env.spray.press("p");
      env.advance(0.04);
      env.spray.release("p");
      env.advance(0.05);
    }
    expect(env.spray.strokes).toBe(20);
    env.advance(0.6);
    expect(env.spray.active).toBe(false);
    expect(total(env.frames)).toBeGreaterThan(20 * SPRAY.plumeDroplets * 0.97);
  });
});

describe("a hold", () => {
  it.each(RATES)("carries the plume into one steady spray with no gap or second puff at %i fps", (fps) => {
    const env = run(fps);
    env.spray.press("p");
    const opening = env.advance(0.6);
    // Once the mist has started no frame is empty, and it never swells again after the plume.
    const first = opening.findIndex((count) => count > 0);
    const steady = SPRAY.steadyRate / fps;
    expect(Math.min(...opening.slice(first + 1))).toBeGreaterThan(steady * 0.3);
    const late = opening.slice(Math.ceil(0.22 * fps));
    expect(Math.max(...late)).toBeLessThan(steady * 1.12);
    expect(env.spray.strokes).toBe(1);
  });

  it.each([5, 30])("stays steady for %i seconds", (seconds) => {
    const env = run(60);
    env.spray.press("p");
    env.advance(0.5);
    const frames = env.advance(seconds);
    const perSecond = total(frames) / seconds;
    expect(Math.abs(perSecond / SPRAY.steadyRate - 1)).toBeLessThan(0.03);
    expect(env.spray.travel).toBeGreaterThan(0.95);
    expect(env.spray.strokes).toBe(1);
  });

  it.each(RATES)("stops at the very next frame when released at %i fps", (fps) => {
    const env = run(fps);
    for (const held of [0.21, 0.35, 3]) {
      env.spray.press("p");
      env.advance(held);
      env.spray.release("p");
      expect(total(env.advance(1))).toBe(0);
    }
  });

  it("emits the same mist at any frame rate either side of the threshold", () => {
    for (const held of [SPRAY.holdAfter - 0.02, SPRAY.holdAfter + 0.05, 1]) {
      const [slow, , fast] = RATES.map((fps) => {
        const env = run(fps);
        env.spray.press("p");
        env.advance(held);
        env.spray.release("p");
        env.advance(1);
        return total(env.frames);
      });
      // Within one 30 fps frame's worth of steady flow.
      expect(Math.abs(slow - fast)).toBeLessThan(SPRAY.steadyRate / 30 + SPRAY.plumeDroplets * 0.06);
    }
  });

  it("reports a tap, then a hold, then idle, without needing frames", () => {
    const { spray } = run(60);
    const seen: string[] = [];
    spray.onStatus((status) => seen.push(status));
    spray.press("p");
    vi.advanceTimersByTime(SPRAY.holdAfter * 1000 + 1);
    vi.advanceTimersByTime(3000);
    spray.release("p");
    expect(seen).toEqual(["tap", "hold", "idle"]);
  });
});

describe("who holds the pump", () => {
  it("ignores a second finger and only lets the owner release", () => {
    const { spray, advance } = run(60);
    expect(spray.press("first")).toBe(true);
    expect(spray.press("second")).toBe(false);
    spray.release("second");
    expect(spray.held).toBe(true);
    advance(1);
    spray.release("first");
    expect(spray.held).toBe(false);
    expect(spray.strokes).toBe(1);
  });

  it("lets a committed tap finish when capture is lost, and never resumes by itself", () => {
    const env = run(60);
    env.spray.press("p");
    env.advance(0.03);
    env.spray.cancelHold();
    env.advance(0.5);
    expect(total(env.frames)).toBeGreaterThan(SPRAY.plumeDroplets * 0.97);
    expect(total(env.advance(2))).toBe(0);
  });

  it("stops everything when hidden, emptied or closed", () => {
    const env = run(60);
    env.spray.press("p");
    env.advance(1);
    env.spray.stop();
    expect(total(env.advance(2))).toBe(0);
    env.spray.press("p");
    env.spray.setEnabled(false);
    expect(env.spray.held).toBe(false);
    expect(env.spray.press("p")).toBe(false);
    env.spray.setEnabled(true);
    expect(total(env.advance(1))).toBe(0);
    expect(env.spray.press("p")).toBe(true);
  });

  it("gives assistive technology one full tap", () => {
    const env = run(60);
    expect(env.spray.tap()).toBe(true);
    vi.advanceTimersByTime(200);
    env.advance(0.5);
    expect(env.spray.strokes).toBe(1);
    expect(env.spray.held).toBe(false);
    expect(total(env.frames)).toBeGreaterThan(SPRAY.plumeDroplets * 0.97);
  });

  it("does not replay time lost to a suspended tab", () => {
    const env = run(60);
    env.spray.press("p");
    env.advance(1);
    expect(env.spray.step(45)).toBeLessThan(SPRAY.steadyRate * 0.12);
  });
});
