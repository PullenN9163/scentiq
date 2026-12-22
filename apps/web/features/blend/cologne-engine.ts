import * as THREE from "three";
import { colorDensity, type Density } from "./blend-tint";
import { BOTTLE, GRAVITY, TiltedCavity, cavityRadiusAt, innerProfile, sloshFrequency } from "./bottle-geometry";
import { BUBBLES, PLUMES, createLiquidUniforms, type LiquidUniforms } from "./liquid-material";
import { WaterSurface, springTo } from "./liquid-physics";
import type { SprayController } from "./spray-control";
import { MistSystem } from "./spray-mist";

/**
 * The bottle's moving parts as plain objects. One conductor steps them in order from the render
 * loop (bottle, pump, liquid, mist), so 60 fps of motion never re-renders React.
 */

/** Where the nozzle points, as a turn about the bottle's axis from straight at the viewer. */
export const NOZZLE_TURN = 0.95;
/** How far a press pushes the actuator down. */
export const ACTUATOR_TRAVEL = 0.06;
/** How quickly the water's motion dies away (1/s): it rocks a few times, then settles. */
const WATER_DAMPING = 0.6;
/** Scales the bottle's measured acceleration so a flick reads clearly on a phone-sized bottle. */
const SLOSH_GAIN = 0.8;
/** Small ripples lose their energy to the glass faster than a big slosh does, and die away. */
const FINE_DAMPING = 1.6;
const FINE_ENERGY = 60;
/**
 * Surface tension: damps short ripples fast while barely touching the slosh itself (about 3%/s
 * on the first mode). Without it the non-dispersive solver piles ripples into spiky crests.
 */
const WATER_SMOOTHING = 0.05;
/** How high a slosh may climb the glass (scene units). */
const WATER_MAX_HEIGHT = 0.55;
/** Seconds for the water to pick up (or lose) the bottle's spin through friction at the glass. */
const SPIN_UP = 1.4;
/** How much deeper than true scale the whirlpool is drawn, so a spin shows on screen. */
const WHIRLPOOL_GAIN = 16;
/** Deepest the whirlpool may dip, centre to rim (scene units). */
const WHIRLPOOL_MAX_DEPTH = 0.22;
/** How far a drag can carry the bottle sideways before it resists. */
const MAX_SHIFT = 0.42;
/** Seconds for an added scent's colour to diffuse from its plume into the whole blend. */
const DIFFUSE = 2.8;
/** The longest step the bottle and liquid take; a slower device simply sees fewer frames. */
const MAX_STEP = 1 / 15;
/** A gap this long was a hidden tab or a stall. It is skipped, never replayed. */
const SUSPENDED = 0.25;
/** The cavity's outline from the floor up. */
const PROFILE = innerProfile().reverse();
const TURN = Math.PI * 2;

type Spring = { value: number; velocity: number };

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/* ------------------------------------------------------------------------------------------ */

/** Dragging: the bottle's spin, carry and tilt. The pump has its own controller. */
export class BottleRig {
  readonly yaw: Spring = { value: 0, velocity: 0 };
  readonly pitch: Spring = { value: 0, velocity: 0 };
  readonly roll: Spring = { value: 0, velocity: 0 };
  /** Sideways carry of the whole bottle, following the finger. */
  readonly shift: Spring = { value: 0, velocity: 0 };
  dragging = false;
  private pointer: number | null = null;
  private dragX = 0;
  private dragY = 0;
  private dragStartX = 0;
  private shiftTarget = 0;
  private moveStamp = 0;
  /** Seconds since the last drag, for the glide back to face the viewer. */
  private sinceInput = 10;
  private busy = true;
  private invalidate: (() => void) | null = null;

  /** Give the rig the canvas's invalidate, so input can wake an idle, on-demand canvas. */
  attach(invalidate: (() => void) | null) {
    this.invalidate = invalidate;
  }

  wake() {
    this.busy = true;
    this.invalidate?.();
  }

  /** Something is still moving: render another frame. */
  keepAwake() {
    this.busy = true;
  }

  /** Whether anything asked for another frame since the last call. */
  takeBusy(): boolean {
    const busy = this.busy;
    this.busy = false;
    return busy;
  }

  /** Begin a drag. A second finger never joins or steals one. */
  pointerDown(id: number, x: number, y: number, stamp: number): boolean {
    if (this.pointer !== null) return false;
    this.pointer = id;
    this.dragging = true;
    this.dragX = x;
    this.dragY = y;
    this.dragStartX = x - this.shift.value / 0.004;
    this.moveStamp = stamp;
    this.yaw.velocity = 0;
    this.wake();
    return true;
  }

  pointerMove(id: number, x: number, y: number, stamp: number, canTilt: boolean) {
    if (this.pointer !== id) return;
    const dx = x - this.dragX;
    const dy = y - this.dragY;
    const dt = Math.max(1 / 240, (stamp - this.moveStamp) / 1000 || 1 / 60);
    this.dragX = x;
    this.dragY = y;
    this.moveStamp = stamp;
    this.yaw.value += dx * 0.005;
    // Follow the finger's speed, smoothed, for the throw on release.
    this.yaw.velocity = this.yaw.velocity * 0.6 + ((dx * 0.005) / dt) * 0.4;
    // The bottle is carried with the finger, rubber-banding at the edge of its reach.
    const reach = (x - this.dragStartX) * 0.004;
    this.shiftTarget = MAX_SHIFT * Math.tanh(reach / MAX_SHIFT);
    if (canTilt) this.pitch.value = clamp(this.pitch.value + dy * 0.004, -0.38, 0.38);
    this.wake();
  }

  pointerUp(id: number) {
    if (this.pointer !== id) return;
    this.release();
  }

  /** Let go of the bottle, whoever holds it. */
  release() {
    if (this.pointer === null) return;
    this.pointer = null;
    this.dragging = false;
    this.yaw.velocity = clamp(this.yaw.velocity, -14, 14);
    this.shiftTarget = 0;
    this.wake();
  }

  /** Stand still, facing the viewer. */
  rest() {
    this.release();
    for (const spring of [this.yaw, this.pitch, this.roll, this.shift]) {
      spring.value = 0;
      spring.velocity = 0;
    }
  }

  /** Advance spin, tilt and nudge, and pose the two groups that carry the bottle. */
  step(dt: number, tilt: THREE.Object3D | null, spin: THREE.Object3D | null) {
    if (this.dragging) {
      this.sinceInput = 0;
    } else {
      this.sinceInput += dt;
      // Inertia with a little friction; after a pause it glides back to face the viewer.
      this.yaw.velocity *= Math.exp(-dt * 2.2);
      this.yaw.value += this.yaw.velocity * dt;
      if (this.sinceInput > 2.2 && Math.abs(this.yaw.velocity) < 0.6) {
        springTo(this.yaw, Math.round(this.yaw.value / TURN) * TURN, 7, 5.2, dt);
      }
      springTo(this.pitch, 0, 38, 7, dt);
    }
    // Follows the finger tightly, and on release snaps home and stops dead (critically damped):
    // the glass is rigid, so it is the water inside that keeps moving.
    if (this.dragging) springTo(this.shift, this.shiftTarget, 220, 30, dt);
    else springTo(this.shift, 0, 110, 21, dt);
    // Leans into its motion, the way a carried glass tips.
    springTo(this.roll, clamp(-this.shift.velocity * 0.05, -0.22, 0.22), 90, 19, dt);
    if (tilt) {
      tilt.position.x = this.shift.value;
      tilt.rotation.x = this.pitch.value;
      tilt.rotation.z = this.roll.value;
    }
    if (spin) spin.rotation.y = this.yaw.value;
    const facing = Math.abs(this.yaw.value - Math.round(this.yaw.value / TURN) * TURN);
    const still =
      !this.dragging &&
      Math.abs(this.yaw.velocity) < 1e-3 &&
      facing < 1e-3 &&
      Math.abs(this.pitch.value) + Math.abs(this.roll.value) + Math.abs(this.pitch.velocity) + Math.abs(this.roll.velocity) < 1e-3 &&
      Math.abs(this.shift.value) + Math.abs(this.shift.velocity) < 1e-3;
    if (!still) this.keepAwake();
  }
}

/* ------------------------------------------------------------------------------------------ */

type Bubble = { active: boolean; r: number; angle: number; y: number; speed: number; size: number; phase: number };

/** What the bottle should hold: its level, the mixed colour, and the scent just added, if any. */
export type LiquidTarget = { level: number; density: Density; added: string | null };

/** The liquid: pour, water waves, spin, colour and rising bubbles, written to its uniforms. */
export class LiquidSim {
  readonly uniforms: LiquidUniforms = createLiquidUniforms();
  /** Water across the cavity, in the water's own (slowly spinning) frame. */
  readonly water = new WaterSurface(BOTTLE.radius - BOTTLE.wall - 0.006, 40);
  private readonly texels = new Float32Array(this.water.size * this.water.size * 4);
  private readonly halfTexels = new Uint16Array(this.water.size * this.water.size * 4);
  readonly texture: THREE.DataTexture;
  private readonly cavity = new TiltedCavity();
  private readonly level: Spring = { value: 0, velocity: 0 };
  private target: LiquidTarget = { level: 0, density: [0, 0, 0], added: null };
  private readonly density = new THREE.Vector3();
  private readonly fromDensity = new THREE.Vector3();
  private readonly toDensity = new THREE.Vector3();
  /** Seconds since the last scent went in; past DIFFUSE it is fully mixed. */
  private mixing = DIFFUSE;
  private plumeAngle = 0;
  /** The water's own spin (rad/s) and heading: it lags the bottle's, as real water does. */
  private spin = 0;
  private heading = 0;
  private lastCentre: THREE.Vector3 | null = null;
  private readonly lastVelocity = new THREE.Vector3();
  private readonly accel = new THREE.Vector3();
  private seenStrokes = 0;
  /** How much the water was moving at the last step. */
  private energy = 0;
  private reduced = false;
  private readonly bubbles: Bubble[] = Array.from({ length: BUBBLES }, () => ({
    active: false,
    r: 0,
    angle: 0,
    y: 0,
    speed: 0,
    size: 0,
    phase: 0,
  }));
  private readonly scratch = { centre: new THREE.Vector3(), velocity: new THREE.Vector3(), accel: new THREE.Vector3(), at: new THREE.Vector3() };

  private labelTurn = 0;

  /** `simple` devices get one even tint, without the plume of a scent mixing in. */
  constructor(private readonly simple = false, private readonly random: () => number = Math.random) {
    const n = this.water.size;
    this.texture = new THREE.DataTexture(this.halfTexels, n, n, THREE.RGBAFormat, THREE.HalfFloatType);
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.wrapS = THREE.ClampToEdgeWrapping;
    this.texture.wrapT = THREE.ClampToEdgeWrapping;
    this.texture.needsUpdate = true;
    this.uniforms.uWater.value = this.texture;
    this.uniforms.uWaterRadius.value = this.water.radius;
    this.uniforms.uWaterInner.value = this.water.radius - 1.25 * this.water.dx;
  }

  dispose() {
    this.texture.dispose();
  }

  /** The studio sweep behind the bottle, which shows through the liquid. */
  setBackdrop(texture: THREE.Texture | null) {
    this.uniforms.uBackdrop.value = texture;
    this.uniforms.uHasBackdrop.value = texture ? 1 : 0;
  }

  /** Current height of the liquid standing upright, above the floor. */
  get height(): number {
    return this.level.value;
  }

  /** How far round the glass the label is turned to face the viewer. */
  setLabelTurn(turn: number) {
    this.labelTurn = turn;
  }

  /** New contents. A scent joining others pours in as a plume that diffuses into the blend. */
  setTarget(target: LiquidTarget, reducedMotion: boolean) {
    const joining = target.added !== null && this.target.level > 0 && target.level > 0;
    const fresh = this.target.level <= 0;
    this.reduced = reducedMotion;
    this.target = target;
    this.toDensity.fromArray(target.density);
    if (fresh || reducedMotion) this.density.copy(this.toDensity);
    this.fromDensity.copy(this.density);
    if (reducedMotion) {
      this.level.value = target.level;
      this.level.velocity = 0;
      this.mixing = DIFFUSE;
      this.calm();
      return;
    }
    this.mixing = joining || fresh ? 0 : DIFFUSE * 0.55;
    if (joining && target.added) {
      this.uniforms.uPlumeTint.value.fromArray(colorDensity(target.added));
      this.plumeAngle = this.random() * TURN;
      // It slips in quietly: one low ring on the surface and a few bubbles, no splash.
      this.water.impulse(Math.cos(this.plumeAngle) * 0.12, Math.sin(this.plumeAngle) * 0.12, -0.035, 0.13);
      this.spawnBubbles(5, this.level.value);
    } else this.uniforms.uPlumeTint.value.set(0, 0, 0);
  }

  private calm() {
    this.water.still();
    this.spin = 0;
    for (const bubble of this.bubbles) bubble.active = false;
  }

  step(dt: number, frame: THREE.Object3D, rig: BottleRig, strokes: number) {
    const { target, uniforms, scratch, water } = this;
    springTo(this.level, target.level, 26, 10.2, dt);
    const settledLevel = Math.abs(this.level.value - target.level) < 1e-4 && Math.abs(this.level.velocity) < 1e-3;
    if (settledLevel) this.level.value = target.level;
    // An empty bottle has no surface to slosh.
    frame.visible = this.level.value > 0.002;

    // Where the liquid's centre of mass is, and how hard the bottle is accelerating it.
    frame.updateWorldMatrix(true, false);
    const world = frame.matrixWorld;
    const centre = scratch.centre.set(0, BOTTLE.floor + this.level.value / 2, 0).applyMatrix4(world);
    // Pouring raises the centre too, but only the bottle's own motion moves the water.
    if (this.lastCentre) {
      const velocity = scratch.velocity.copy(centre).sub(this.lastCentre).divideScalar(dt);
      const accel = scratch.accel.copy(velocity).sub(this.lastVelocity).divideScalar(dt);
      // Light low-pass: frame timing jitter would otherwise read as tiny jolts.
      this.accel.lerp(accel.clampLength(0, GRAVITY * 0.5), 0.5);
      this.lastVelocity.copy(velocity);
      this.lastCentre.copy(centre);
    } else this.lastCentre = centre.clone();

    // The water's own spin follows the bottle's slowly, through friction at the glass: spin the
    // bottle and the water stays put, then catches up and forms a whirlpool.
    this.spin += (rig.yaw.velocity - this.spin) * (1 - Math.exp(-dt / SPIN_UP));
    this.heading += this.spin * dt;
    const fx = uniforms.uFluidX.value.set(Math.cos(this.heading), 0, -Math.sin(this.heading));
    const fz = uniforms.uFluidZ.value.set(Math.sin(this.heading), 0, Math.cos(this.heading));

    // Each stroke of the pump nudges the liquid once. Holding it adds nothing more.
    if (strokes !== this.seenStrokes) {
      this.seenStrokes = strokes;
      if (!this.reduced && this.level.value > 0.05) {
        water.impulse(0, 0, -0.014, 0.1);
        this.spawnBubbles(2, this.level.value);
      }
    }

    if (!this.reduced) {
      // Wave speed chosen so the first sloshing mode rings as deep water in this bottle would.
      const radius = water.radius;
      // (Slower than a 14 cm bottle: the bottle reads larger on screen, and a slow, heavy slosh is calmer.)
      const waveSpeed = (0.6 * sloshFrequency(radius, Math.max(this.level.value, 0.05)) * radius) / 1.8412;
      const ax = this.accel.x * fx.x + this.accel.z * fx.z;
      const az = this.accel.x * fz.x + this.accel.z * fz.z;
      // Shallow liquid cannot rise further than it is deep.
      const tallest = Math.min(WATER_MAX_HEIGHT, Math.max(0.002, this.level.value * 0.8));
      water.step(dt, ax * SLOSH_GAIN, az * SLOSH_GAIN, GRAVITY, waveSpeed, WATER_DAMPING + (rig.dragging ? 0 : FINE_DAMPING * (1 - clamp(this.energy / FINE_ENERGY, 0, 1))), tallest, WATER_SMOOTHING);
    }
    const energy = (this.energy = water.energy(GRAVITY));
    const rippling = energy > 0.05;
    // The last ripples are far too small to see: stop dead rather than draw them for minutes.
    if (!rippling && !rig.dragging && energy > 0) water.still();
    water.writeTexture(this.texels);
    for (let index = 0; index < this.texels.length; index += 1) this.halfTexels[index] = THREE.DataUtils.toHalfFloat(this.texels[index]);
    this.texture.needsUpdate = true;

    // At true scale a whirlpool in a bottle this size is a fraction of a millimetre deep, so it is
    // exaggerated to be seen, and capped so repeated spins never empty the middle.
    uniforms.uVortex.value = Math.min(
      (WHIRLPOOL_GAIN * this.spin * this.spin) / (2 * GRAVITY),
      Math.min(WHIRLPOOL_MAX_DEPTH, this.level.value * 0.5) / (water.radius * water.radius),
    );
    uniforms.uBottom.value.set(0, BOTTLE.floor, 0).applyMatrix4(world);
    const axis = uniforms.uAxis.value.set(0, 1, 0).transformDirection(world);
    uniforms.uLabel.value.set(Math.sin(this.labelTurn), 0, Math.cos(this.labelTurn)).transformDirection(world);
    // Leaning changes where a level surface crosses the axis; the amount of liquid never changes.
    uniforms.uLevel.value = this.cavity.heightFor(this.level.value, Math.acos(clamp(axis.y, -1, 1)));
    uniforms.uCavity.value = Math.max(0.1, cavityRadiusAt(BOTTLE.floor + clamp(this.level.value, 0.14, 1.9), PROFILE) - 0.006);

    this.stepColor(dt, world);
    const bubbling = this.stepBubbles(dt, world);
    if (rippling || Math.abs(this.spin) > 0.02 || !settledLevel || bubbling || this.mixing < DIFFUSE) rig.keepAwake();
  }

  /** The new scent sinks and spreads as a soft plume while the whole liquid takes on the mix. */
  private stepColor(dt: number, world: THREE.Matrix4) {
    const { uniforms } = this;
    this.mixing = Math.min(DIFFUSE, this.mixing + dt);
    const t = this.mixing / DIFFUSE;
    const mixed = t * t * (3 - 2 * t);
    this.density.lerpVectors(this.fromDensity, this.toDensity, mixed);
    uniforms.uTint.value.copy(this.density);
    const depth = this.level.value;
    for (let index = 0; index < PLUMES; index += 1) {
      const plume = uniforms.uPlumes.value[index];
      if (this.simple || t >= 1) {
        plume.w = 0;
        continue;
      }
      // Later puffs trail the first one down and curl to the sides.
      const own = clamp((t - index * 0.05) / 0.95, 0, 1);
      const sink = 1 - (1 - own) ** 2.4;
      const angle = this.plumeAngle + index * 2.2 + own * 1.6;
      const out = 0.06 + 0.24 * own * (index === 0 ? 0.35 : 1);
      const radius = 0.075 + 0.42 * own;
      this.scratch.at
        .set(Math.cos(angle) * out, BOTTLE.floor + depth * (0.96 - (0.72 - index * 0.17) * sink), Math.sin(angle) * out)
        .applyMatrix4(world);
      plume.set(this.scratch.at.x, this.scratch.at.y, this.scratch.at.z, radius);
      // Spreading thins it: the same drop of colour over a larger ball.
      uniforms.uPlumeStrength.value[index] = 7 * (0.075 / radius) ** 1.25 * Math.min(1, own * 12) * (1 - mixed);
    }
  }

  /** Bubbles rise, accelerating to their terminal speed, wobble, and pop at the surface. */
  private stepBubbles(dt: number, world: THREE.Matrix4): boolean {
    let bubbling = false;
    this.bubbles.forEach((bubble, index) => {
      const slot = this.uniforms.uBubbles.value[index];
      if (bubble.active) {
        bubble.speed = Math.min(bubble.speed + dt * 1.2, 0.35 + bubble.size * 9);
        bubble.y += bubble.speed * dt;
        bubble.phase += dt * 9;
        if (bubble.y > this.level.value - bubble.size * 1.5) bubble.active = false;
        else bubbling = true;
      }
      if (!bubble.active) {
        slot.w = 0;
        return;
      }
      const wobble = Math.sin(bubble.phase) * 0.012;
      const at = this.scratch.at
        .set(Math.cos(bubble.angle) * bubble.r + wobble, BOTTLE.floor + bubble.y, Math.sin(bubble.angle) * bubble.r)
        .applyMatrix4(world);
      slot.set(at.x, at.y, at.z, bubble.size);
    });
    return bubbling;
  }

  private spawnBubbles(count: number, level: number) {
    let spawned = 0;
    for (const bubble of this.bubbles) {
      if (spawned >= count) break;
      if (bubble.active) continue;
      bubble.active = true;
      // They leave the foot of the dip tube.
      bubble.r = 0.03 + this.random() * 0.09;
      bubble.angle = this.random() * TURN;
      bubble.y = 0.04 + this.random() * Math.min(0.22, level * 0.4);
      bubble.speed = 0.05;
      bubble.size = 0.007 + this.random() ** 2 * 0.013;
      bubble.phase = this.random() * 6;
      spawned += 1;
    }
  }
}

/* ------------------------------------------------------------------------------------------ */

const MIST_VERTEX = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
uniform float uScale;
varying float vAlpha;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float size = aSize * uScale / max(-mv.z, 0.1);
  // Below a pixel or so a droplet fades instead of flickering.
  gl_PointSize = max(size, 1.5);
  vAlpha = aAlpha * min(1.0, (size * size) / 2.25);
}
`;

const MIST_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
varying float vAlpha;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d = dot(p, p);
  if (d > 1.0 || vAlpha <= 0.0005) discard;
  // Soft all the way to nothing at the rim: droplets have no outlines.
  float a = (exp(-d * 3.4) - 0.0334) * vAlpha;
  gl_FragColor = vec4(uColor * a, a);
}
`;

/** The spray's droplets on the GPU: a point cloud fed from the mist simulation each frame. */
export class MistDriver {
  readonly system: MistSystem;
  readonly geometry = new THREE.BufferGeometry();
  readonly material = new THREE.ShaderMaterial({
    vertexShader: MIST_VERTEX,
    fragmentShader: MIST_FRAGMENT,
    uniforms: { uScale: { value: 400 }, uColor: { value: new THREE.Color("#ffffff") } },
    transparent: true,
    depthWrite: false,
    premultipliedAlpha: true,
    blending: THREE.NormalBlending,
  });
  private readonly from = new THREE.Vector3();
  private readonly to = new THREE.Vector3();
  private readonly direction = new THREE.Vector3();
  private placed = false;
  private sprayed = false;

  constructor(system = new MistSystem()) {
    this.system = system;
    const dynamic = (array: Float32Array, size: number) => new THREE.BufferAttribute(array, size).setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute("position", dynamic(system.positions, 3));
    this.geometry.setAttribute("aSize", dynamic(system.sizes, 1));
    this.geometry.setAttribute("aAlpha", dynamic(system.alphas, 1));
    // One droplet, still invisible: drawing it with the first frame readies the mist's shader, so
    // the first spray never stutters.
    this.geometry.setDrawRange(0, 1);
  }

  /** Fine mist is mostly white light scattering; the blend barely tints it. */
  setTint(color: string) {
    this.material.uniforms.uColor.value.set("#f4f1ec").lerp(new THREE.Color(color), 0.06);
  }

  /** Pixels per scene unit at distance 1, so droplets keep their size in perspective. */
  setViewport(heightPx: number, dpr: number, fovDegrees: number) {
    this.material.uniforms.uScale.value = (heightPx * dpr) / (2 * Math.tan(THREE.MathUtils.degToRad(fovDegrees) / 2));
  }

  /** `count` droplets left the nozzle during `dt`. Its pose is read after the pump has moved. */
  step(dt: number, count: number, nozzle: THREE.Object3D | null) {
    if (nozzle) {
      nozzle.updateWorldMatrix(true, false);
      this.to.setFromMatrixPosition(nozzle.matrixWorld);
      if (!this.placed) this.from.copy(this.to);
      this.placed = true;
      this.system.step(dt);
      if (count > 0) {
        this.direction.set(0, 0, 1).transformDirection(nozzle.matrixWorld);
        // A hint of lift, as the jet leaves slightly upward.
        this.direction.y += 0.05;
        this.direction.normalize();
        this.system.emit(count, this.from, this.to, this.direction, dt);
      }
      this.from.copy(this.to);
    }
    const live = this.system.live;
    if (live > 0) this.sprayed = true;
    if (this.sprayed) this.geometry.setDrawRange(0, live);
    if (live === 0) return;
    for (const [name, size] of [["position", 3], ["aSize", 1], ["aAlpha", 1]] as const) {
      const attribute = this.geometry.attributes[name] as THREE.BufferAttribute;
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, live * size);
      attribute.needsUpdate = true;
    }
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}

/* ------------------------------------------------------------------------------------------ */

/** The scene objects the conductor moves. */
export type StageParts = {
  tilt: THREE.Object3D | null;
  spin: THREE.Object3D | null;
  actuator: THREE.Object3D | null;
  nozzle: THREE.Object3D | null;
  liquid: THREE.Object3D | null;
  /** The bottle's shadow and light on the surface, which slide along with it. */
  ground: THREE.Object3D | null;
};

/** Steps everything once per frame, in the order the motion passes from one part to the next. */
export class Conductor {
  readonly parts: StageParts = { tilt: null, spin: null, actuator: null, nozzle: null, liquid: null, ground: null };
  private asleep = true;
  private mistShare = 1;
  private mistCarry = 0;

  constructor(
    readonly rig: BottleRig,
    readonly spray: SprayController,
    readonly liquid: LiquidSim,
    readonly mist: MistDriver,
  ) {}

  attach(part: keyof StageParts, object: THREE.Object3D | null) {
    this.parts[part] = object;
    this.rig.wake();
  }

  /** Lighter devices draw a share of the droplets. The timing of the spray never changes. */
  setMistShare(share: number) {
    this.mistShare = share;
  }

  dispose() {
    this.liquid.dispose();
    this.mist.dispose();
  }

  /**
   * Advance everything. `reducedMotion` keeps the pump still and lets nothing fly. Returns
   * whether this frame continued the one before, so its length says how fast the device draws.
   */
  step(delta: number, reducedMotion: boolean): boolean {
    const { rig, spray, liquid, mist, parts } = this;
    // The first frame after idling carries the whole idle time, and a hidden tab carries even
    // more. Neither happened as far as the liquid is concerned.
    const continuous = !this.asleep && delta > 0 && delta <= SUSPENDED;
    const elapsed = continuous ? delta : 1 / 60;
    const dt = Math.min(elapsed, MAX_STEP);
    if (reducedMotion) rig.rest();
    rig.step(dt, parts.tilt, parts.spin);
    if (parts.ground) parts.ground.position.x = rig.shift.value;
    this.mistCarry += spray.step(elapsed) * this.mistShare;
    const droplets = Math.floor(this.mistCarry);
    this.mistCarry -= droplets;
    if (parts.actuator) parts.actuator.position.y = reducedMotion ? 0 : -ACTUATOR_TRAVEL * spray.travel;
    if (parts.liquid) liquid.step(dt, parts.liquid, rig, spray.strokes);
    if (reducedMotion) mist.system.clear();
    mist.step(elapsed, reducedMotion ? 0 : droplets, parts.nozzle);
    if (spray.active || mist.system.active) rig.keepAwake();
    return continuous;
  }

  /** After drawing: whether another frame is needed. */
  finish(): boolean {
    const busy = this.rig.takeBusy();
    this.asleep = !busy;
    return busy;
  }
}
