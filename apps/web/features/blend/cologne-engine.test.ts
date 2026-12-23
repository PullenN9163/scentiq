import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";

import { blendDensity } from "./blend-tint";
import { ACTUATOR_TRAVEL, BOTTLE, liquidLevel, volumeTable } from "./bottle-geometry";
import { BottleRig, Conductor, LiquidSim, MistDriver } from "./cologne-engine";
import { SprayController } from "./spray-control";
import { DEFAULT_MIST, MIST_CAPACITY, MistSystem } from "./spray-mist";
import { seeded } from "./test-random";

const table = volumeTable();
const amber = blendDensity([{ color: "#c9892f", share: 1 }]);
const teal = blendDensity([{ color: "#5d9ea6", share: 1 }]);

/** The bottle's parts wired as the scene wires them, without a canvas. */
function bottle(fps = 60, fill = 0.85) {
  const rig = new BottleRig();
  const spray = new SprayController();
  const liquid = new LiquidSim(false, seeded(5));
  const mist = new MistDriver(new MistSystem(MIST_CAPACITY, DEFAULT_MIST, seeded(9)));
  const conductor = new Conductor(rig, spray, liquid, mist);
  const [tilt, spin, actuator, nozzle, body] = Array.from({ length: 5 }, () => new THREE.Group());
  tilt.position.y = BOTTLE.base;
  spin.position.y = -BOTTLE.base;
  nozzle.position.set(0.14, 1.4, 0.1);
  tilt.add(spin);
  spin.add(actuator, body);
  actuator.add(nozzle);
  for (const [name, part] of Object.entries({ tilt, spin, actuator, nozzle, liquid: body })) conductor.attach(name as "tilt", part);
  liquid.setTarget({ level: liquidLevel(table, fill), density: amber, added: null }, false);
  const invalidate = vi.fn();
  rig.attach(invalidate);
  spray.onWake(() => rig.wake());
  let busy = true;
  const advance = (seconds: number, reduced = false) => {
    for (let frame = 0; frame < Math.round(seconds * fps); frame += 1) {
      conductor.step(1 / fps, reduced);
      busy = conductor.finish();
    }
  };
  const settle = () => {
    let seconds = 0;
    while (busy && seconds < 40) {
      advance(0.25);
      seconds += 0.25;
    }
    return seconds;
  };
  return { rig, spray, liquid, mist, conductor, actuator, invalidate, advance, settle, idle: () => !busy };
}

/** Steepest slope of the water across the glass, as an angle in degrees. */
function lean(liquid: LiquidSim) {
  // The texture holds half-precision floats.
  const data = (liquid.uniforms.uWater.value as THREE.DataTexture).image.data as unknown as Uint16Array;
  const half = THREE.DataUtils.fromHalfFloat;
  let steepest = 0;
  for (let index = 0; index < data.length; index += 4) steepest = Math.max(steepest, Math.hypot(half(data[index + 1]), half(data[index + 2])));
  return (Math.atan(steepest) * 180) / Math.PI;
}

describe("conductor", () => {
  it("draws nothing once the bottle is at rest, and wakes for a spray", () => {
    const env = bottle();
    expect(env.settle()).toBeLessThan(6);
    env.invalidate.mockClear();
    env.spray.press("p");
    expect(env.invalidate).toHaveBeenCalled();
    env.spray.release("p");
    env.advance(0.1);
    expect(env.idle()).toBe(false);
    expect(env.settle()).toBeLessThan(8);
  });

  it("keeps drawing through a long, motionless hold, then through the mist left in the air", () => {
    const env = bottle();
    env.settle();
    env.spray.press("p");
    env.advance(6);
    expect(env.idle()).toBe(false);
    expect(env.mist.system.live).toBeGreaterThan(500);
    expect(env.actuator.position.y).toBeLessThan(-ACTUATOR_TRAVEL * 0.95);
    env.spray.release("p");
    env.advance(0.3);
    expect(env.mist.system.active).toBe(true);
    expect(env.idle()).toBe(false);
    env.settle();
    expect(env.mist.system.live).toBe(0);
    expect(env.idle()).toBe(true);
    expect(env.actuator.position.y).toBeCloseTo(0, 9);
  });

  it("nudges the liquid once per stroke; holding adds nothing, and the level never drops", () => {
    const env = bottle();
    env.settle();
    const level = env.liquid.height;
    env.spray.press("p");
    env.advance(0.4);
    const nudged = lean(env.liquid);
    expect(nudged).toBeGreaterThan(0);
    expect(nudged).toBeLessThan(6);
    env.advance(8);
    expect(lean(env.liquid)).toBeLessThan(nudged * 0.35);
    env.spray.release("p");
    env.settle();
    expect(env.liquid.height).toBe(level);
  });

  it("does not fast-forward after the tab was hidden", () => {
    const env = bottle();
    env.settle();
    env.spray.press("p");
    env.advance(1);
    const before = env.mist.system.live;
    env.conductor.step(600, false);
    expect(env.mist.system.live).toBeLessThan(before + 80);
    expect(env.mist.system.live).toBeGreaterThan(before - 120);
  });

  it("moves nothing in reduced motion, yet still takes the blend's level and colour", () => {
    const env = bottle();
    env.liquid.setTarget({ level: liquidLevel(table, 0.4), density: teal, added: "#5d9ea6" }, true);
    env.spray.press("p");
    env.advance(2, true);
    expect(env.actuator.position.y).toBe(0);
    expect(env.mist.system.live).toBe(0);
    expect(env.liquid.height).toBe(liquidLevel(table, 0.4));
    expect(env.liquid.uniforms.uTint.value.toArray()).toEqual(teal);
    env.spray.release("p");
    env.advance(0.5, true);
    expect(env.idle()).toBe(true);
  });
});

describe("liquid", () => {
  it("draws nothing in an empty bottle, and shows again once a scent is poured", () => {
    const env = bottle(60, 0);
    env.advance(0.2);
    const body = env.conductor.parts.liquid!;
    expect(body.visible).toBe(false);
    env.liquid.setTarget({ level: liquidLevel(table, 0.4), density: amber, added: null }, false);
    env.rig.wake();
    env.advance(0.5);
    expect(body.visible).toBe(true);
  });

  it.each([30, 60, 120])("leans calmly in a firm drag and comes level again at %i fps", (fps) => {
    const env = bottle(fps);
    env.settle();
    env.rig.pointerDown(1, 0, 0, 0);
    let steepest = 0;
    for (let frame = 1; frame <= fps * 0.3; frame += 1) {
      env.rig.pointerMove(1, (frame / (fps * 0.3)) * 160, 0, (frame / fps) * 1000, true);
      env.advance(1 / fps);
      steepest = Math.max(steepest, lean(env.liquid));
    }
    env.rig.pointerUp(1);
    for (let step = 0; step < 20; step += 1) {
      env.advance(0.1);
      steepest = Math.max(steepest, lean(env.liquid));
    }
    expect(steepest).toBeGreaterThan(1);
    expect(steepest).toBeLessThan(30);
    expect(env.settle()).toBeLessThan(15);
    expect(lean(env.liquid)).toBeLessThan(0.05);
    expect(env.liquid.height).toBeCloseTo(liquidLevel(table, 0.85), 6);
  });

  it("mixes an added scent into one blend: a plume that is gone when the colour has settled", () => {
    const env = bottle();
    env.settle();
    const mixed = blendDensity([{ color: "#c9892f", share: 0.5 }, { color: "#5d9ea6", share: 0.5 }]);
    env.liquid.setTarget({ level: liquidLevel(table, 0.85), density: mixed, added: "#5d9ea6" }, false);
    env.rig.wake();
    env.advance(0.6);
    expect(env.liquid.uniforms.uPlumes.value.some((plume) => plume.w > 0)).toBe(true);
    const between = env.liquid.uniforms.uTint.value.toArray();
    between.forEach((value, channel) => {
      expect(value).toBeGreaterThanOrEqual(Math.min(amber[channel], mixed[channel]) - 1e-6);
      expect(value).toBeLessThanOrEqual(Math.max(amber[channel], mixed[channel]) + 1e-6);
    });
    env.settle();
    expect(env.liquid.uniforms.uPlumes.value.every((plume) => plume.w === 0)).toBe(true);
    env.liquid.uniforms.uTint.value.toArray().forEach((value, channel) => expect(value).toBeCloseTo(mixed[channel], 6));
  });

  it("lets only the finger that picked the bottle up move it", () => {
    const rig = new BottleRig();
    expect(rig.pointerDown(1, 0, 0, 0)).toBe(true);
    expect(rig.pointerDown(2, 50, 0, 5)).toBe(false);
    rig.pointerUp(2);
    expect(rig.dragging).toBe(true);
    rig.pointerUp(1);
    expect(rig.dragging).toBe(false);
  });
});
