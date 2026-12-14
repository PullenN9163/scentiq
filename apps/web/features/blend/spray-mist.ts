/**
 * The atomizer's spray as a particle system in world space. Droplets leave the nozzle in a
 * narrow cone, are slowed by quadratic air drag, stirred by a little turbulence, sink under
 * gravity and spread into a soft, evaporating cloud. Plain arrays so it is testable and the
 * scene only has to copy them to the GPU.
 */

export type Vec3 = { x: number; y: number; z: number };

export type MistSettings = {
  /** Droplets per spritz. */
  perSpray: number;
  /** Launch speed range, scene units per second. */
  speed: readonly [number, number];
  /** Half-angle of the spray cone, radians. */
  cone: number;
  /** Quadratic drag coefficient. */
  drag: number;
  gravity: number;
  /** Seconds each droplet lives, as a range. */
  life: readonly [number, number];
  /** How long one spritz keeps emitting, seconds. */
  burst: number;
};

export const DEFAULT_MIST: MistSettings = {
  perSpray: 1200,
  speed: [1.4, 7.6],
  cone: 0.2,
  drag: 3.1,
  gravity: 0.45,
  life: [1.0, 2.2],
  burst: 0.16,
};

export class MistSystem {
  readonly capacity: number;
  readonly positions: Float32Array;
  readonly velocities: Float32Array;
  /** Per droplet: age, life, size seed, opacity seed. */
  readonly ages: Float32Array;
  readonly lives: Float32Array;
  readonly seeds: Float32Array;
  readonly sizes: Float32Array;
  readonly alphas: Float32Array;
  private cursor = 0;
  private pending: { origin: Vec3; direction: Vec3; remaining: number; rate: number; carry: number }[] = [];
  private time = 0;

  constructor(
    capacity = 2400,
    readonly settings: MistSettings = DEFAULT_MIST,
    private readonly random: () => number = Math.random,
  ) {
    this.capacity = capacity;
    this.positions = new Float32Array(capacity * 3);
    this.velocities = new Float32Array(capacity * 3);
    this.ages = new Float32Array(capacity).fill(1);
    this.lives = new Float32Array(capacity).fill(1);
    this.seeds = new Float32Array(capacity);
    this.sizes = new Float32Array(capacity);
    this.alphas = new Float32Array(capacity);
  }

  /** True while any droplet is still visible or about to be emitted. */
  get active(): boolean {
    if (this.pending.length > 0) return true;
    for (let index = 0; index < this.capacity; index += 1) if (this.ages[index] < this.lives[index]) return true;
    return false;
  }

  /** Start a spritz from the nozzle along a unit direction. `scale` trims it (0-1). */
  spray(origin: Vec3, direction: Vec3, scale = 1): void {
    const count = Math.round(this.settings.perSpray * scale);
    this.pending.push({ origin: { ...origin }, direction: { ...direction }, remaining: count, rate: count / this.settings.burst, carry: 0 });
  }

  private emit(origin: Vec3, direction: Vec3, head = 0): void {
    const { speed, cone, life } = this.settings;
    const index = this.cursor;
    this.cursor = (this.cursor + 1) % this.capacity;
    // A random direction inside the cone, denser near its axis as real sprays are.
    const spread = cone * Math.sqrt(this.random()) * (0.35 + 0.65 * this.random());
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
    const v = speed[0] + (speed[1] - speed[0]) * this.random() ** 0.7;
    const i3 = index * 3;
    // `head` is how long ago, within this frame, the droplet left the nozzle.
    this.positions[i3] = origin.x + dx * v * head;
    this.positions[i3 + 1] = origin.y + dy * v * head;
    this.positions[i3 + 2] = origin.z + dz * v * head;
    this.velocities[i3] = dx * v;
    this.velocities[i3 + 1] = dy * v;
    this.velocities[i3 + 2] = dz * v;
    this.ages[index] = head;
    this.lives[index] = life[0] + (life[1] - life[0]) * this.random();
    this.seeds[index] = this.random();
  }

  step(dt: number): void {
    this.time += dt;
    for (const burst of this.pending) {
      burst.carry += burst.rate * dt;
      const now = Math.min(burst.remaining, Math.floor(burst.carry));
      burst.carry -= now;
      burst.remaining -= now;
      // Spread each frame's droplets through the frame, so the jet is a stream, not clumps.
      for (let index = 0; index < now; index += 1) this.emit(burst.origin, burst.direction, dt * ((index + this.random()) / now));
    }
    this.pending = this.pending.filter((burst) => burst.remaining > 0);

    const { drag, gravity } = this.settings;
    const t = this.time;
    for (let index = 0; index < this.capacity; index += 1) {
      if (this.ages[index] >= this.lives[index]) {
        this.alphas[index] = 0;
        continue;
      }
      const i3 = index * 3;
      let vx = this.velocities[i3];
      let vy = this.velocities[i3 + 1];
      let vz = this.velocities[i3 + 2];
      const speed = Math.hypot(vx, vy, vz);
      // Quadratic drag, integrated exactly over the step so fast droplets never reverse.
      const slow = 1 / (1 + drag * speed * dt);
      vx *= slow; vy *= slow; vz *= slow;
      // Fine mist hangs in the air: gravity bites less once droplets have slowed and spread.
      const seed = this.seeds[index];
      const px = this.positions[i3];
      const py = this.positions[i3 + 1];
      const pz = this.positions[i3 + 2];
      const swirl = 0.9 * Math.min(1, this.ages[index] * 1.5);
      vx += Math.sin(py * 3.1 + t * 1.7 + seed * 12) * swirl * dt;
      vy += (Math.cos(pz * 2.7 + t * 1.3 + seed * 7) * swirl * 0.6 - gravity) * dt;
      vz += Math.sin(px * 2.3 - t * 1.1 + seed * 5) * swirl * dt;
      this.velocities[i3] = vx;
      this.velocities[i3 + 1] = vy;
      this.velocities[i3 + 2] = vz;
      this.positions[i3] = px + vx * dt;
      this.positions[i3 + 1] = py + vy * dt;
      this.positions[i3 + 2] = pz + vz * dt;
      const age = (this.ages[index] += dt);
      const life = Math.min(1, age / this.lives[index]);
      // Droplets start as a fine, bright jet and bloom into a soft cloud as they evaporate.
      this.sizes[index] = 0.008 + (0.024 + seed * 0.04) * Math.sqrt(Math.min(1, age * 1.6)) + life * 0.07;
      const fadeIn = Math.min(1, age / 0.04);
      this.alphas[index] = fadeIn * (1 - life) ** 1.6 * (0.14 + 0.2 * seed);
    }
  }
}
