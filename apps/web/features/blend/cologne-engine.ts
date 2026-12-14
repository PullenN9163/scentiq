import * as THREE from "three";
import { BOTTLE, GRAVITY, sloshFrequency } from "./bottle-geometry";
import { BUBBLES, MAX_BANDS, createLiquidUniforms, type LiquidUniforms } from "./liquid-material";
import { kickSlosh, restingSlosh, springTo, stepRipple, stepSlosh, surfaceNormal, type Ripple } from "./liquid-physics";
import { MistSystem } from "./spray-mist";

/**
 * The bottle's moving parts as plain objects. The scene's components hold one of each and call
 * `step` from the render loop, so 60 fps of motion never re-renders React.
 */

/** Where the nozzle points, as a turn about the bottle's axis from straight at the viewer. */
export const NOZZLE_TURN = 0.95;
/** How far a press pushes the actuator down. */
export const ACTUATOR_TRAVEL = 0.085;
/** Damping ratio of the slosh: low, as perfume is mostly alcohol. */
const SLOSH_DAMPING = 0.045;
/** Scales the bottle's measured acceleration so a flick reads clearly on a phone-sized bottle. */
const SLOSH_GAIN = 2.4;
const TURN = Math.PI * 2;

type Spring = { value: number; velocity: number };

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/* ------------------------------------------------------------------------------------------ */

/** Pointer input, the pump and the bottle's spin, nudge and tilt. */
export class BottleRig {
  readonly yaw: Spring = { value: 0, velocity: 0 };
  readonly pitch: Spring = { value: 0, velocity: 0 };
  readonly roll: Spring = { value: 0, velocity: 0 };
  dragging = false;
  /** True while a finger or button holds the pump down. */
  pressing = false;
  /** Increments for each spritz, so the liquid and mist can react. */
  sprays = 0;
  /** A press always completes its stroke, however quick the tap or slow the device. */
  private latched = false;
  /** Set by the pump's own handler so the same pointer does not also start a drag. */
  private capturedByPump = false;
  private dragX = 0;
  private dragY = 0;
  private dragVelocity = 0;
  private moveStamp = 0;
  /** Clock time (s) of the last drag, for the glide back to face the viewer. */
  private lastInput = -10;
  private busy = true;
  private invalidate: (() => void) | null = null;

  /** Give the rig the canvas's invalidate, so input can wake an idle, on-demand canvas. */
  attach(invalidate: () => void) {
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

  pressPump() {
    this.capturedByPump = true;
    this.pressing = true;
    this.latched = true;
    this.wake();
  }

  /** Fire one full stroke, as when a scent is added. */
  autoSpray() {
    this.latched = true;
    this.wake();
  }

  /** Where the pump is heading: 1 pressed, 0 at rest. */
  get pumpTarget(): number {
    return this.pressing || this.latched ? 1 : 0;
  }

  /** Called at the bottom of the stroke. */
  fired() {
    this.latched = false;
    this.sprays += 1;
  }

  /** Begin a pointer gesture. Returns false when the pump already claimed it. */
  pointerDown(x: number, y: number, stamp: number): boolean {
    if (this.capturedByPump) {
      this.capturedByPump = false;
      return false;
    }
    this.dragging = true;
    this.dragX = x;
    this.dragY = y;
    this.moveStamp = stamp;
    this.yaw.velocity = 0;
    this.wake();
    return true;
  }

  pointerMove(x: number, y: number, stamp: number, canTilt: boolean) {
    if (!this.dragging) return;
    const dx = x - this.dragX;
    const dy = y - this.dragY;
    const dt = Math.max(1 / 240, (stamp - this.moveStamp) / 1000 || 1 / 60);
    this.dragX = x;
    this.dragY = y;
    this.moveStamp = stamp;
    this.yaw.value += dx * 0.011;
    // Follow the finger's speed, smoothed, for the throw on release.
    this.yaw.velocity = this.yaw.velocity * 0.6 + ((dx * 0.011) / dt) * 0.4;
    this.dragVelocity = this.dragVelocity * 0.5 + (dx / dt) * 0.5;
    if (canTilt) this.pitch.value = clamp(this.pitch.value + dy * 0.004, -0.38, 0.38);
    this.wake();
  }

  pointerUp() {
    this.pressing = false;
    if (this.dragging) {
      this.dragging = false;
      this.yaw.velocity = clamp(this.yaw.velocity, -14, 14);
    }
    this.wake();
  }

  /** Advance spin, tilt and nudge, and pose the two groups that carry the bottle. */
  step(dt: number, now: number, tilt: THREE.Object3D | null, spin: THREE.Object3D | null) {
    if (this.dragging) {
      this.lastInput = now;
    } else {
      // Inertia with a little friction; after a pause it glides back to face the viewer.
      this.yaw.velocity *= Math.exp(-dt * 2.2);
      this.yaw.value += this.yaw.velocity * dt;
      if (now - this.lastInput > 2.2 && Math.abs(this.yaw.velocity) < 0.6) {
        springTo(this.yaw, Math.round(this.yaw.value / TURN) * TURN, 7, 5.2, dt);
      }
      springTo(this.pitch, 0, 38, 7, dt);
    }
    // Sideways speed leans the bottle as if it were nudged on a table.
    springTo(this.roll, clamp(-this.dragVelocity * 0.00055, -0.32, 0.32), 60, 9, dt);
    this.dragVelocity *= Math.exp(-dt * 10);
    if (tilt) {
      tilt.rotation.x = this.pitch.value;
      tilt.rotation.z = this.roll.value;
    }
    if (spin) spin.rotation.y = this.yaw.value;
    const facing = Math.abs(this.yaw.value - Math.round(this.yaw.value / TURN) * TURN);
    const still =
      !this.dragging &&
      Math.abs(this.yaw.velocity) < 1e-3 &&
      facing < 1e-3 &&
      Math.abs(this.pitch.value) + Math.abs(this.roll.value) + Math.abs(this.pitch.velocity) + Math.abs(this.roll.velocity) < 1e-3;
    if (!still) this.keepAwake();
  }
}

/* ------------------------------------------------------------------------------------------ */

/** The pump actuator's travel: stiff on the way down, springy on the way back. */
export class PumpSim {
  private readonly travel = { value: 0, velocity: 0 };
  private fired = false;

  step(dt: number, rig: BottleRig, actuator: THREE.Object3D | null) {
    const target = rig.pumpTarget;
    springTo(this.travel, target, target ? 900 : 520, target ? 48 : 22, dt);
    if (this.travel.value > 0.78 && !this.fired) {
      this.fired = true;
      rig.fired();
    }
    if (this.travel.value < 0.3) this.fired = false;
    if (actuator) actuator.position.y = -ACTUATOR_TRAVEL * clamp(this.travel.value, 0, 1.05);
    if (Math.abs(this.travel.value - target) > 1e-3 || Math.abs(this.travel.velocity) > 1e-3) rig.keepAwake();
  }
}

/* ------------------------------------------------------------------------------------------ */

type Bubble = { active: boolean; r: number; angle: number; y: number; speed: number; size: number; phase: number };

export type LiquidTargets = { level: number; bands: number[] };

/** The liquid: pour, slosh, ripples, layer shear and rising bubbles, written to its uniforms. */
export class LiquidSim {
  readonly uniforms: LiquidUniforms = createLiquidUniforms();
  private readonly slosh = restingSlosh();
  private readonly ripple: Ripple = { amplitude: 0, phase: 0 };
  private readonly level: Spring = { value: 0, velocity: 0 };
  private bands: Spring[] = [];
  private readonly colors: THREE.Color[] = [];
  private targets: LiquidTargets = { level: 0, bands: [] };
  private targetColors: string[] = [];
  private swirl = 0;
  private swirlPhase = 0;
  private lastCentre: THREE.Vector3 | null = null;
  private readonly lastVelocity = new THREE.Vector3();
  private readonly accel = new THREE.Vector3();
  private seenSprays = 0;
  private count = 0;
  private readonly bubbles: Bubble[] = Array.from({ length: BUBBLES }, () => ({
    active: false,
    r: 0,
    angle: 0,
    y: 0,
    speed: 0,
    size: 0,
    phase: 0,
  }));
  private readonly scratch = { centre: new THREE.Vector3(), velocity: new THREE.Vector3(), accel: new THREE.Vector3(), bubble: new THREE.Vector3() };

  /** New pour targets. A new scent kicks the surface and releases bubbles as the level rises. */
  setTargets(targets: LiquidTargets, colors: readonly string[], reducedMotion: boolean) {
    this.targets = targets;
    this.targetColors = colors.slice(0, MAX_BANDS);
    if (colors.length > this.count && this.count > 0 && !reducedMotion) {
      kickSlosh(this.slosh, (Math.random() - 0.5) * 1.2, 1.4);
      this.ripple.amplitude = 0.035;
      this.spawnBubbles(18, targets.level);
    }
    if (reducedMotion || this.count === 0) {
      this.level.value = targets.level;
      this.bands = targets.bands.map((value) => ({ value, velocity: 0 }));
    }
    this.count = colors.length;
  }

  step(dt: number, frame: THREE.Object3D, rig: BottleRig) {
    const { targets, uniforms, scratch } = this;

    // Pour: level and band boundaries ease to where the volume says they should be.
    springTo(this.level, targets.level, 60, 14, dt);
    while (this.bands.length < targets.bands.length) {
      const top = this.bands.length ? this.bands[this.bands.length - 1].value : 0;
      this.bands.push({ value: Math.max(top, this.level.value), velocity: 0 });
    }
    this.bands.length = targets.bands.length;
    this.bands.forEach((band, index) => springTo(band, targets.bands[index], 40, 12, dt));

    // Colours drift toward their targets rather than snapping.
    this.targetColors.forEach((color, index) => {
      const current = uniforms.uColors.value[index];
      if (!this.colors[index]) {
        this.colors[index] = new THREE.Color(color);
        current.copy(this.colors[index]);
      } else this.colors[index].set(color);
      current.lerp(this.colors[index], 1 - Math.exp(-dt * 6));
    });

    // Where the liquid's centre of mass is, and how hard the bottle is accelerating it.
    frame.updateWorldMatrix(true, false);
    const world = frame.matrixWorld;
    const centre = scratch.centre.set(0, BOTTLE.floor + this.level.value / 2, 0).applyMatrix4(world);
    if (this.lastCentre) {
      const velocity = scratch.velocity.copy(centre).sub(this.lastCentre).divideScalar(dt);
      const accel = scratch.accel.copy(velocity).sub(this.lastVelocity).divideScalar(dt);
      // Light low-pass: frame timing jitter would otherwise read as tiny jolts.
      this.accel.lerp(accel.clampLength(0, GRAVITY * 0.6), 0.5);
      this.lastVelocity.copy(velocity);
      this.lastCentre.copy(centre);
    } else this.lastCentre = centre.clone();

    if (rig.sprays !== this.seenSprays) {
      this.seenSprays = rig.sprays;
      // The spritz recoils the bottle away from the nozzle, so the liquid lags and rises on the
      // nozzle side; the press itself thumps the surface into ripples.
      const aim = NOZZLE_TURN + rig.yaw.value;
      kickSlosh(this.slosh, Math.sin(aim) * 0.9, Math.cos(aim) * 0.9);
      this.ripple.amplitude = Math.max(this.ripple.amplitude, 0.022);
      this.spawnBubbles(6, this.level.value);
    }

    const omega = sloshFrequency(BOTTLE.radius - BOTTLE.wall, Math.max(this.level.value, 0.05));
    stepSlosh(this.slosh, this.accel.x * SLOSH_GAIN, this.accel.z * SLOSH_GAIN, dt, omega, SLOSH_DAMPING, GRAVITY);
    stepRipple(this.ripple, dt);

    // Spinning the bottle shears the layers a little; it settles once the spin stops.
    this.swirl += (Math.min(0.06, Math.abs(rig.yaw.velocity) * 0.012) - this.swirl) * (1 - Math.exp(-dt * 3));
    this.swirlPhase += rig.yaw.velocity * dt * 0.6;

    const [nx, ny, nz] = surfaceNormal(this.slosh);
    uniforms.uN.value.set(nx, ny, nz);
    uniforms.uBottom.value.set(0, BOTTLE.floor, 0).applyMatrix4(world);
    uniforms.uAxis.value.set(0, 1, 0).transformDirection(world);
    uniforms.uLevel.value = this.level.value;
    this.bands.forEach((band, index) => {
      uniforms.uBands.value[index] = band.value;
    });
    uniforms.uCount.value = clamp(targets.bands.length, 1, MAX_BANDS);
    uniforms.uRipple.value.set(this.ripple.amplitude, 22, this.ripple.phase);
    uniforms.uSwirl.value.set(this.swirl, this.swirlPhase);

    const bubbling = this.stepBubbles(dt, world);
    const moving =
      Math.abs(this.slosh.x) + Math.abs(this.slosh.z) + (Math.abs(this.slosh.vx) + Math.abs(this.slosh.vz)) * 0.1 > 0.0015 ||
      this.ripple.amplitude > 0 ||
      Math.abs(this.level.value - targets.level) > 1e-4 ||
      this.swirl > 1e-3 ||
      bubbling;
    if (moving) rig.keepAwake();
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
      const wobble = Math.sin(bubble.phase) * 0.015;
      const at = this.scratch.bubble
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
      // Most rise in the dip tube's wake; a few from anywhere on the floor.
      bubble.r = Math.random() < 0.6 ? 0.04 + Math.random() * 0.08 : Math.random() * 0.55;
      bubble.angle = Math.random() * Math.PI * 2;
      bubble.y = Math.random() * Math.min(0.25, level * 0.5);
      bubble.speed = 0.05;
      bubble.size = 0.012 + Math.random() ** 2 * 0.026;
      bubble.phase = Math.random() * 6;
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
  gl_PointSize = aSize * uScale / max(-mv.z, 0.1);
  vAlpha = aAlpha;
}
`;

const MIST_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
varying float vAlpha;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d = dot(p, p);
  if (d > 1.0 || vAlpha <= 0.001) discard;
  // A soft droplet: a bright core inside a gaussian halo.
  float a = (exp(-d * 4.0) * 0.85 + exp(-d * 18.0) * 0.35) * vAlpha;
  gl_FragColor = vec4(uColor * a, a);
}
`;

/** The spray's droplets on the GPU: a point cloud fed from the mist simulation each frame. */
export class MistDriver {
  readonly system = new MistSystem(3600);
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
  private seenSprays = 0;
  private readonly origin = new THREE.Vector3();
  private readonly direction = new THREE.Vector3();

  constructor() {
    const { system } = this;
    this.geometry.setAttribute("position", new THREE.BufferAttribute(system.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute("aSize", new THREE.BufferAttribute(system.sizes, 1).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute("aAlpha", new THREE.BufferAttribute(system.alphas, 1).setUsage(THREE.DynamicDrawUsage));
  }

  /** Fine mist is mostly white light scattering; the blend only tints it. */
  setTint(color: string) {
    this.material.uniforms.uColor.value.set("#ffffff").lerp(new THREE.Color(color), 0.08);
  }

  /** Pixels per scene unit at distance 1, so droplets keep their size in perspective. */
  setViewport(heightPx: number, dpr: number, fovDegrees: number) {
    this.material.uniforms.uScale.value = (heightPx * dpr) / (2 * Math.tan(THREE.MathUtils.degToRad(fovDegrees) / 2));
  }

  step(dt: number, rig: BottleRig, nozzle: THREE.Object3D | null, scale: number) {
    if (rig.sprays !== this.seenSprays && nozzle) {
      this.seenSprays = rig.sprays;
      nozzle.getWorldPosition(this.origin);
      this.direction.set(0, 0, 1).transformDirection(nozzle.matrixWorld);
      // A hint of lift, as the jet leaves slightly upward.
      this.direction.y += 0.06;
      this.direction.normalize();
      this.system.spray(this.origin, this.direction, scale);
    }
    if (!this.system.active) return;
    this.system.step(dt);
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.aSize.needsUpdate = true;
    this.geometry.attributes.aAlpha.needsUpdate = true;
    rig.keepAwake();
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}
