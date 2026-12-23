import { describe, expect, it } from "vitest";

import { Turntable } from "./turn";

const settle = (table: Turntable, frames = 1200) => {
  for (let frame = 0; frame < frames; frame += 1) if (!table.step(1 / 60)) return frame;
  return frames;
};

describe("Turntable", () => {
  it("coasts after a flick and then stops drawing", () => {
    const table = new Turntable();
    table.grab();
    for (let move = 0; move < 6; move += 1) table.drag(12, 0, 1 / 60);
    const dropped = table.turn;
    table.release();
    expect(settle(table)).toBeLessThan(400);
    expect(table.turn).toBeGreaterThan(dropped);
  });

  it("does not move by itself when motion is reduced", () => {
    const table = new Turntable(true);
    expect(table.step(1 / 60)).toBe(false);
    table.grab();
    table.drag(50, 0, 1 / 60);
    const dropped = table.turn;
    table.release();
    table.step(1);
    expect(table.turn).toBe(dropped);
    table.faceFront();
    expect(table.turn).toBe(0);
  });

  it("sways from rest until it is touched, and never tips over", () => {
    const table = new Turntable();
    table.step(1 / 60);
    expect(Math.abs(table.turn)).toBeLessThan(0.001);
    for (let frame = 0; frame < 200; frame += 1) table.step(1 / 60);
    expect(Math.abs(table.turn)).toBeGreaterThan(0.05);
    table.grab();
    table.drag(0, 5000, 1 / 60);
    expect(table.lean).toBeLessThan(0.4);
  });

  it("returns to the front by the short way round", () => {
    const table = new Turntable();
    table.nudge(Math.PI * 4 + 0.4);
    table.faceFront();
    expect(table.turn).toBeCloseTo(0.4, 5);
    settle(table);
    expect(table.turn).toBe(0);
  });
});
