/**
 * The atomizer's spray as a particle system in world space. Droplets leave the nozzle in a narrow
 * cone, are slowed by quadratic drag toward the air the jet drags along with it, stirred by light
 * turbulence, and evaporate into a soft haze. The spray controller decides how many leave each
 * frame; this only flies them. Plain arrays, so it is testable and cheap to copy to the GPU.
 */

export type Vec3 = { x: number; y: number; z: number };

export type MistSettings = {
  /** Launch speed range, scene units per second. */
  speed: readonly [number, number];
  /** Half-angle of the spray cone, radians. */
  cone: number;
  /** Quadratic drag coefficient. */
  drag: number;
  gravity: number;
  /** Seconds each droplet lives, as a range. */
  life: readonly [number, number];
  /** Share of droplets that open into soft haze; the rest stay a fine, short-lived spray. */
  haze: number;
};

export const DEFAULT_MIST: MistSettings = {
  speed: [3.2, 8.4],
  cone: 0.19,
  drag: 2.1,
  gravity: 0.34,
  life: [0.7, 1.7],
  haze: 0.3,
};

/** Room for several quick taps over a steady spray (about 1,500 a second living 1.2 s). */
export const MIST_CAPACITY = 5200;
/** Once this much of the pool is flying, new mist thins out smoothly rather than hitting a wall. */
const THIN_FROM = 0.6;
/** Longest slice flown at once, so a slow frame bends the same paths as a fast one. */
const MAX_SLICE = 1 / 30;

export class MistSystem {
  readonly capacity: number;
  readonly positions: Float32Array;
  readonly velocities: Float32Array;
  /** Per droplet: age, life and a random seed. */
  readonly ages: Float32Array;
  readonly lives: Float32Array;
  readonly seeds: Float32Array;
  readonly sizes: Float32Array;
  readonly alphas: Float32Array;
  /** Droplets in the air. They fill the arrays from the start, so only these are drawn. */
  live = 0;
  private time = 0;
  private thinning = 0;

  constructor(
    capacity = MIST_CAPACITY,
    readonly settings: MistSettings = DEFAULT_MIST,
    private readonly random: () => number = Math.random,
  ) {
    this.capacity = capacity;
    this.positions = new Float32Array(capacity * 3);
    this.velocities = new Float32Array(capacity * 3);
    this.ages = new Float32Array(capacity);
    this.lives = new Float32Array(capacity).fill(1);
    this.seeds = new Float32Array(capacity);
    this.sizes = new Float32Array(capacity);
    this.alphas = new Float32Array(capacity);
  }

  get active(): boolean {
    return this.live > 0;
  }

  clear(): void {
    this.live = 0;
    this.thinning = 0;
  }

  /**
   * Launch `count` droplets spread through the last `dt` seconds, while the nozzle travelled from
   * `from` to `to`. A moving bottle therefore lays down a continuous stream, not a clump a frame.
   */
  emit(count: number, from: Vec3, to: Vec3, direction: Vec3, dt: number): void {
    for (let index = 0; index < count; index += 1) {
      // Thin out gracefully as the pool fills. Living droplets are never recycled.
      const full = this.live / this.capacity;
      this.thinning += Math.max(0, Math.min(1, (1 - full) / (1 - THIN_FROM)));
      if (this.thinning < 1) continue;
      this.thinning -= 1;
      if (this.live >= this.capacity) return;
      const when = (index + this.random()) / count;
      this.launch(from, to, when, direction, dt * (1 - when));
    }
  }

  private launch(from: Vec3, to: Vec3, when: number, direction: Vec3, head: number): void {
    const { speed, cone, life, haze } = this.settings;
    const index = this.live;
    this.live += 1;
    // A random direction inside the cone, denser near its axis as real sprays are.
    const spread = cone * Math.sqrt(this.random()) * (0.4 + 0.6 * this.random());
    const around = this.random() * Math.PI * 2;
    // Two vectors perpendicular to the direction.
    const helper = Math.abs(direction.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
    let ux = direction.y * helper.z - direction.z * helper.y;
    let uy = direction.z * helper.x - direction.x * helper.z;
    let uz = direction.x * helper.y - direction.y * helper.x;
    const ul = Math.hypot(ux, uy, uz) || 1;
    ux /= ul; uy /= ul; uz /= ul;
    const vx = direction.y * uz - direction.z * uy;
    const vy = direction.z * ux - direction.x * uz;
    const vz = direction.x * uy - direction.y * ux;
    const s = Math.sin(spread);
    const c = Math.cos(spread);
    const dx = direction.x * c + (ux * Math.cos(around) + vx * Math.sin(around)) * s;
    const dy = direction.y * c + (uy * Math.cos(around) + vy * Math.sin(around)) * s;
    const dz = direction.z * c + (uz * Math.cos(around) + vz * Math.sin(around)) * s;
    // The seed also decides what the droplet becomes: below `haze` it opens into soft vapour.
    const seed = this.random();
    const soft = seed < haze;
    const v = speed[0] + (speed[1] - speed[0]) * this.random() ** (soft ? 0.6 : 0.9);
    const i3 = index * 3;
    this.positions[i3] = from.x + (to.x - from.x) * when;
    this.positions[i3 + 1] = from.y + (to.y - from.y) * when;
    this.positions[i3 + 2] = from.z + (to.z - from.z) * when;
    this.velocities[i3] = dx * v;
    this.velocities[i3 + 1] = dy * v;
    this.velocities[i3 + 2] = dz * v;
    this.ages[index] = 0;
    this.lives[index] = (life[0] + (life[1] - life[0]) * this.random()) * (soft ? 1.1 : 0.8);
    this.seeds[index] = seed;
    // Fly it for the part of the frame since it left the nozzle.
    this.fly(index, head);
  }

  step(dt: number): void {
    const slices = Math.max(1, Math.ceil(dt / MAX_SLICE));
    const h = dt / slices;
    for (let slice = 0; slice < slices; slice += 1) {
      this.time += h;
      for (let index = 0; index < this.live; index += 1) {
        // An evaporated droplet's slot is filled by the last one, so the pool stays packed.
        while (index < this.live && this.ages[index] + h >= this.lives[index]) this.remove(index);
        if (index < this.live) this.fly(index, h);
      }
    }
  }

  private remove(index: number): void {
    const last = this.live - 1;
    if (index !== last) {
      this.positions.copyWithin(index * 3, last * 3, last * 3 + 3);
      this.velocities.copyWithin(index * 3, last * 3, last * 3 + 3);
      for (const array of [this.ages, this.lives, this.seeds, this.sizes, this.alphas]) array[index] = array[last];
    }
    this.alphas[last] = 0;
    this.live = last;
  }

  private fly(index: number, dt: number): void {
    const { drag, gravity, haze } = this.settings;
    const i3 = index * 3;
    const seed = this.seeds[index];
    const soft = seed < haze;
    const age = (this.ages[index] += dt);
    let vx = this.velocities[i3];
    let vy = this.velocities[i3 + 1];
    let vz = this.velocities[i3 + 2];
    const speed = Math.hypot(vx, vy, vz) || 1e-6;
    // The jet drags air along, so droplets slow toward a drift that fades, not to a dead stop.
    // Quadratic drag, integrated exactly over the step, so fast droplets never reverse.
    // Each settles to a drift of its own, so the plume draws out instead of bunching at its head.
    const drift = Math.min(speed, (0.55 + 1.9 * ((seed * 7.31) % 1)) * Math.exp(-age * 1.25));
    const slip = speed - drift;
    const next = (drift + slip / (1 + drag * slip * dt)) / speed;
    vx *= next; vy *= next; vz *= next;
    const px = this.positions[i3];
    const py = this.positions[i3 + 1];
    const pz = this.positions[i3 + 2];
    const t = this.time;
    const swirl = 0.75 * Math.min(1, age * 1.4);
    vx += Math.sin(py * 3.1 + t * 1.7 + seed * 12) * swirl * dt;
    vy += (Math.cos(pz * 2.7 + t * 1.3 + seed * 7) * swirl * 0.6 - gravity * (soft ? 0.5 : 1)) * dt;
    vz += Math.sin(px * 2.3 - t * 1.1 + seed * 5) * swirl * dt;
    this.velocities[i3] = vx;
    this.velocities[i3 + 1] = vy;
    this.velocities[i3 + 2] = vz;
    this.positions[i3] = px + vx * dt;
    this.positions[i3 + 1] = py + vy * dt;
    this.positions[i3 + 2] = pz + vz * dt;
    const life = Math.min(1, age / this.lives[index]);
    const open = Math.sqrt(Math.min(1, age * 1.3));
    if (soft) {
      // Haze: opens wide and very faint, so many overlap into one soft cloud with no edges.
      this.sizes[index] = 0.02 + 0.34 * open + 0.2 * life;
      this.alphas[index] = Math.min(1, age / 0.05) * (1 - life) ** 1.5 * (0.044 - 0.031 * open);
    } else {
      // Fine spray: stays small and directional, and is gone before it could glitter.
      this.sizes[index] = 0.011 + 0.017 * open * (0.5 + seed);
      this.alphas[index] = Math.min(1, age / 0.012) * (1 - life) ** 2 * (0.36 - 0.25 * open);
    }
  }
}
