/**
 * The liquid's free surface as water: a linear shallow-water solver on a grid across the round
 * cavity. Heights live at cell centres and velocities on the faces between cells (a staggered
 * "C" grid), so waves travel, reflect off the glass and interfere, and no volume is ever lost.
 *
 * The bottle's motion drives it the way it drives real water: an acceleration `a` pushes the
 * water back, and under a steady `a` the surface settles at a slope of -a/g. The wave speed is
 * chosen so the tank's first sloshing mode rings at the frequency deep water in this bottle
 * would, which keeps the shallow-water model honest about how quickly the bottle sloshes.
 */

export class WaterSurface {
  /** Cells across the diameter. */
  readonly size: number;
  readonly radius: number;
  readonly dx: number;
  /** Surface height above (or below) the still level, per cell. */
  readonly eta: Float32Array;
  /** 1 where the cell is inside the glass. */
  readonly wet: Uint8Array;
  /** x-velocity on vertical faces: (size + 1) per row. */
  private readonly u: Float32Array;
  /** z-velocity on horizontal faces: size per row, size + 1 rows. */
  private readonly v: Float32Array;
  private readonly uOpen: Uint8Array;
  private readonly vOpen: Uint8Array;
  /** For each dry cell, the wet cell it copies, so the texture has no false edge at the wall. */
  private readonly nearestWet: Int32Array;
  private readonly scratch: Float32Array;

  constructor(radius: number, size = 40) {
    this.size = size;
    this.radius = radius;
    this.dx = (radius * 2) / size;
    const n = size;
    this.eta = new Float32Array(n * n);
    this.wet = new Uint8Array(n * n);
    this.u = new Float32Array((n + 1) * n);
    this.v = new Float32Array(n * (n + 1));
    this.uOpen = new Uint8Array((n + 1) * n);
    this.vOpen = new Uint8Array(n * (n + 1));
    this.nearestWet = new Int32Array(n * n).fill(-1);
    this.scratch = new Float32Array(n * n);
    for (let j = 0; j < n; j += 1) {
      for (let i = 0; i < n; i += 1) {
        const [x, z] = this.centre(i, j);
        this.wet[j * n + i] = Math.hypot(x, z) < radius ? 1 : 0;
      }
    }
    // A face is open only between two wet cells: the glass wall is a closed boundary.
    for (let j = 0; j < n; j += 1) {
      for (let i = 1; i < n; i += 1) this.uOpen[j * (n + 1) + i] = this.wet[j * n + i - 1] & this.wet[j * n + i];
    }
    for (let j = 1; j < n; j += 1) {
      for (let i = 0; i < n; i += 1) this.vOpen[j * n + i] = this.wet[(j - 1) * n + i] & this.wet[j * n + i];
    }
    for (let c = 0; c < n * n; c += 1) {
      if (this.wet[c]) continue;
      const i = c % n;
      const j = Math.floor(c / n);
      const [x, z] = this.centre(i, j);
      const r = Math.hypot(x, z) || 1;
      // Walk in toward the middle until the first wet cell.
      for (let step = 0; step < n; step += 1) {
        const t = Math.max(0, (radius - this.dx * (0.5 + step * 0.5)) / r);
        const wi = Math.min(n - 1, Math.max(0, Math.floor((x * t + radius) / this.dx)));
        const wj = Math.min(n - 1, Math.max(0, Math.floor((z * t + radius) / this.dx)));
        if (this.wet[wj * n + wi]) {
          this.nearestWet[c] = wj * n + wi;
          break;
        }
      }
    }
  }

  /** Centre of a cell, relative to the bottle's axis. */
  centre(i: number, j: number): [number, number] {
    return [-this.radius + (i + 0.5) * this.dx, -this.radius + (j + 0.5) * this.dx];
  }

  /**
   * Advance by `dt` under horizontal acceleration (ax, az). `waveSpeed` sets how fast waves
   * travel; `damping` (1/s) is how quickly motion dies away; `smoothing` is how much the finest
   * ripples are smoothed per sixtieth of a second.
   */
  step(
    dt: number,
    ax: number,
    az: number,
    gravity: number,
    waveSpeed: number,
    damping: number,
    maxHeight = 0.42,
    smoothing = 0.04,
  ): void {
    const n = this.size;
    const { eta, u, v, uOpen, vOpen, dx, wet } = this;
    const depth = (waveSpeed * waveSpeed) / gravity;
    // Stay inside the CFL limit, however long the frame was.
    const steps = Math.max(1, Math.ceil(dt / ((0.45 * dx) / waveSpeed)));
    const h = dt / steps;
    const keep = Math.exp(-damping * h);
    const g = gravity / dx;
    const flow = (depth * h) / dx;
    const smoothStep = smoothing * h * 60;
    for (let s = 0; s < steps; s += 1) {
      for (let j = 0; j < n; j += 1) {
        const row = j * n;
        const faces = j * (n + 1);
        for (let i = 1; i < n; i += 1) {
          const f = faces + i;
          if (!uOpen[f]) continue;
          u[f] = (u[f] + h * (-g * (eta[row + i] - eta[row + i - 1]) - ax)) * keep;
        }
      }
      for (let j = 1; j < n; j += 1) {
        for (let i = 0; i < n; i += 1) {
          const f = j * n + i;
          if (!vOpen[f]) continue;
          v[f] = (v[f] + h * (-g * (eta[f] - eta[f - n]) - az)) * keep;
        }
      }
      for (let j = 0; j < n; j += 1) {
        for (let i = 0; i < n; i += 1) {
          const c = j * n + i;
          if (!wet[c]) continue;
          const div = u[j * (n + 1) + i + 1] - u[j * (n + 1) + i] + v[(j + 1) * n + i] - v[c];
          eta[c] -= flow * div;
        }
      }
      // A touch of surface tension: smooth the finest ripples so the grid never shows. It goes
      // in every substep: smoothing the heights once a frame, out of step with the velocities,
      // can feed the finest ripples instead of damping them, until they fill the surface.
      this.smooth(smoothStep, maxHeight);
    }
  }

  private smooth(amount: number, maxHeight: number) {
    const n = this.size;
    const { eta, wet, scratch } = this;
    scratch.set(eta);
    for (let j = 0; j < n; j += 1) {
      for (let i = 0; i < n; i += 1) {
        const c = j * n + i;
        if (!wet[c]) continue;
        let sum = 0;
        let count = 0;
        if (i > 0 && wet[c - 1]) { sum += scratch[c - 1]; count += 1; }
        if (i < n - 1 && wet[c + 1]) { sum += scratch[c + 1]; count += 1; }
        if (j > 0 && wet[c - n]) { sum += scratch[c - n]; count += 1; }
        if (j < n - 1 && wet[c + n]) { sum += scratch[c + n]; count += 1; }
        // Exchanging with neighbours keeps the volume exact.
        const next = count ? scratch[c] + amount * (sum - count * scratch[c]) : scratch[c];
        eta[c] = Math.max(-maxHeight, Math.min(maxHeight, next));
      }
    }
  }

  /** Drop a smooth bump (or dip, if negative) into the water, without changing its volume. */
  impulse(x: number, z: number, amount: number, spread = 0.12): void {
    const n = this.size;
    let added = 0;
    let wetCount = 0;
    for (let j = 0; j < n; j += 1) {
      for (let i = 0; i < n; i += 1) {
        const c = j * n + i;
        if (!this.wet[c]) continue;
        const [cx, cz] = this.centre(i, j);
        const bump = amount * Math.exp(-((cx - x) ** 2 + (cz - z) ** 2) / (spread * spread));
        this.eta[c] += bump;
        added += bump;
        wetCount += 1;
      }
    }
    const correction = added / Math.max(1, wetCount);
    for (let c = 0; c < n * n; c += 1) if (this.wet[c]) this.eta[c] -= correction;
  }

  /** Give all the water a shove, in scene units per second. */
  push(vx: number, vz: number): void {
    for (let f = 0; f < this.u.length; f += 1) if (this.uOpen[f]) this.u[f] += vx;
    for (let f = 0; f < this.v.length; f += 1) if (this.vOpen[f]) this.v[f] += vz;
  }

  /** Come to rest at once: a flat surface with nothing moving under it. */
  still(): void {
    this.eta.fill(0);
    this.u.fill(0);
    this.v.fill(0);
  }

  /** Mean height of the wet surface: stays 0, as no water is created or lost. */
  mean(): number {
    let sum = 0;
    let count = 0;
    for (let c = 0; c < this.eta.length; c += 1) {
      if (!this.wet[c]) continue;
      sum += this.eta[c];
      count += 1;
    }
    return sum / Math.max(1, count);
  }

  /** How much the surface is still moving: kinetic plus potential, unscaled. */
  energy(gravity: number): number {
    let e = 0;
    for (let c = 0; c < this.eta.length; c += 1) if (this.wet[c]) e += gravity * this.eta[c] * this.eta[c];
    for (let f = 0; f < this.u.length; f += 1) e += this.u[f] * this.u[f];
    for (let f = 0; f < this.v.length; f += 1) e += this.v[f] * this.v[f];
    return e;
  }

  /** Height at a point, bilinear between cell centres. */
  heightAt(x: number, z: number): number {
    const n = this.size;
    const fx = Math.min(n - 1.001, Math.max(0, (x + this.radius) / this.dx - 0.5));
    const fz = Math.min(n - 1.001, Math.max(0, (z + this.radius) / this.dx - 0.5));
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const tx = fx - i;
    const tz = fz - j;
    const at = (a: number, b: number) => this.filled(b * n + a);
    return (at(i, j) * (1 - tx) + at(i + 1, j) * tx) * (1 - tz) + (at(i, j + 1) * (1 - tx) + at(i + 1, j + 1) * tx) * tz;
  }

  private filled(c: number): number {
    if (this.wet[c]) return this.eta[c];
    const source = this.nearestWet[c];
    return source >= 0 ? this.eta[source] : 0;
  }

  /**
   * Write height and slope per cell for the shader: RGBA = (height, d/dx, d/dz, 1), with dry
   * cells copying their nearest wet neighbour so filtering never pulls the edge toward zero.
   */
  writeTexture(out: Float32Array): void {
    const n = this.size;
    for (let j = 0; j < n; j += 1) {
      for (let i = 0; i < n; i += 1) {
        const c = j * n + i;
        const left = this.filled(j * n + Math.max(0, i - 1));
        const right = this.filled(j * n + Math.min(n - 1, i + 1));
        const up = this.filled(Math.max(0, j - 1) * n + i);
        const down = this.filled(Math.min(n - 1, j + 1) * n + i);
        out[c * 4] = this.filled(c);
        out[c * 4 + 1] = (right - left) / (2 * this.dx);
        out[c * 4 + 2] = (down - up) / (2 * this.dx);
        out[c * 4 + 3] = 1;
      }
    }
  }
}

/** A critically damped spring toward a target: used for the pour, the pump and the rig. */
export function springTo(
  state: { value: number; velocity: number },
  target: number,
  stiffness: number,
  damping: number,
  dt: number,
): void {
  const steps = Math.max(1, Math.ceil(dt / (1 / 240)));
  const h = dt / steps;
  for (let index = 0; index < steps; index += 1) {
    state.velocity += (stiffness * (target - state.value) - damping * state.velocity) * h;
    state.value += state.velocity * h;
  }
}
