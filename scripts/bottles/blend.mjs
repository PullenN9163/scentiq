/**
 * Turns the Blend Studio's bottle into triangles for `render.py`.
 *
 *   node scripts/bottles/blend.mjs OUT
 *
 * It writes the bottle twice, with clear liquid and with liquid that lets no red through. Comparing
 * the two pictures shows how much liquid each pixel looks through, so `houses.py` can make a mask
 * that lets the app give the liquid any color. Needs Node 24 or later.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";

// The app leaves ".ts" off its imports, which Node does not.
registerHooks({ resolve: (name, context, next) => next(name === "./bottle-geometry" ? `${name}.ts` : name, context) });
const { ATOMIZER, BOTTLE, MAX_LIQUID_Y, innerProfile, liquidProfile, outerProfile } = await import("../../apps/web/features/blend/bottle-geometry.ts");
const { LABEL_ARC, LABEL_RADIUS, LABEL_TALL, LABEL_Y } = await import("../../apps/web/features/blend/cologne-label.ts");

const out = process.argv[2];
if (!out) throw new Error("Usage: blend.mjs OUT");
mkdirSync(out, { recursive: true });

/** Millimetres in one unit of the studio's scene. */
const MM = 50;
const FILL = 0.84;

/** Spins a profile of [radius, height] points round the axis. Going up it faces out; going down it faces in. */
function lathe(profile, { from = 0, to = Math.PI * 2, steps = 128 } = {}) {
  const positions = [];
  const indices = [];
  for (const [r, y] of profile) {
    for (let step = 0; step <= steps; step += 1) {
      const angle = from + ((to - from) * step) / steps;
      positions.push(r * Math.sin(angle) * MM, y * MM, r * Math.cos(angle) * MM);
    }
  }
  const row = steps + 1;
  for (let ring = 0; ring < profile.length - 1; ring += 1) {
    for (let step = 0; step < steps; step += 1) {
      const at = ring * row + step;
      if (profile[ring][0] > 0) indices.push(at, at + 1, at + row + 1);
      if (profile[ring + 1][0] > 0) indices.push(at, at + row + 1, at + row);
    }
  }
  return { positions, indices };
}

/** A capped cylinder with softened rims. */
function drum(radius, bottom, top, soft) {
  const rim = (y, sign) => Array.from({ length: 7 }, (_, step) => {
    const angle = (step / 6) * (Math.PI / 2);
    return sign < 0 ? [radius - soft + soft * Math.sin(angle), y + soft - soft * Math.cos(angle)] : [radius - soft + soft * Math.cos(angle), y - soft + soft * Math.sin(angle)];
  });
  return lathe([[0, bottom], ...rim(bottom, -1), ...rim(top, 1), [0, top]]);
}

/** Moves a mesh and tips it so its axis points at the viewer. */
function facing({ positions, indices }, [x, y, z]) {
  const moved = [];
  for (let at = 0; at < positions.length; at += 3) moved.push(positions[at] + x * MM, -positions[at + 2] + y * MM, positions[at + 1] + z * MM);
  return { positions: moved, indices };
}

const clear = { color: "#ffffff", finish: "glass", depth: 0 };
const silver = { color: "#d2d3d5", finish: "metal" };
const surface = BOTTLE.floor + (MAX_LIQUID_Y - BOTTLE.floor) * FILL;
const under = liquidProfile().filter(([, y]) => y < surface);
const liquid = lathe([...under, [under.at(-1)[0], surface], [0, surface]]);
const paper = LABEL_TALL / 2;

for (const [name, color] of [["blend-clear", "#ffffff"], ["blend-mask", "#00ffff"]]) {
  const pieces = [
    { role: "body", paint: clear, mesh: lathe(outerProfile()) },
    { role: "cavity", paint: clear, mesh: lathe(innerProfile()) },
    { role: "liquid", paint: { color, finish: "glass" }, mesh: liquid },
    { role: "tube", paint: { color: "#f4f4ef", finish: "plastic" }, mesh: drum(0.026, BOTTLE.floor + 0.05, ATOMIZER.collarBottom, 0.008) },
    { role: "solid", paint: { color: "#f6f1e7", finish: "plastic" }, mesh: lathe([[LABEL_RADIUS, LABEL_Y - paper], [LABEL_RADIUS, LABEL_Y + paper]], { from: -LABEL_ARC / 2, to: LABEL_ARC / 2, steps: 64 }) },
    { role: "solid", paint: silver, mesh: drum(ATOMIZER.collarRadius, ATOMIZER.collarBottom, ATOMIZER.collarTop, 0.022) },
    { role: "solid", paint: silver, mesh: drum(0.06, ATOMIZER.collarTop - 0.02, ATOMIZER.headBottom + 0.02, 0.01) },
    { role: "solid", paint: silver, mesh: drum(ATOMIZER.headRadius, ATOMIZER.headBottom, ATOMIZER.headTop, 0.022) },
    { role: "solid", paint: { color: "#161617", finish: "plastic" }, mesh: facing(drum(0.02, 0, 0.03, 0.004), [0.085, ATOMIZER.nozzle, 0.125]) },
  ];
  writeFileSync(join(out, `${name}.json`), JSON.stringify({ name, slug: name, art: { ink: null, foil: null }, pieces }));
}
