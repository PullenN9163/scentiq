/**
 * The liquid's free surface, modelled as its first sloshing mode: a damped two-axis pendulum
 * driven by the horizontal acceleration of the bottle. Under a steady acceleration `a` the
 * surface settles at a tilt of -a/g, as real liquid does; any jolt rings at the tank's natural
 * frequency and dies away.
 */

export type Slosh = {
  /** Surface slope along world x and along world z (dy/dx, dy/dz as angles), in radians. */
  x: number;
  z: number;
  vx: number;
  vz: number;
};

export const MAX_TILT = 0.55;

export function restingSlosh(): Slosh {
  return { x: 0, z: 0, vx: 0, vz: 0 };
}

/**
 * Advance the surface by `dt` seconds under horizontal acceleration (ax, az), in scene units/s².
 * Semi-implicit Euler in sub-steps, so it stays stable at low frame rates.
 */
export function stepSlosh(
  slosh: Slosh,
  ax: number,
  az: number,
  dt: number,
  omega: number,
  damping: number,
  gravity: number,
): void {
  const steps = Math.max(1, Math.ceil((dt * omega) / 0.25));
  const h = dt / steps;
  const k = omega * omega;
  const c = 2 * damping * omega;
  for (let index = 0; index < steps; index += 1) {
    slosh.vx += (-k * slosh.x - c * slosh.vx - (k * ax) / gravity) * h;
    slosh.vz += (-k * slosh.z - c * slosh.vz - (k * az) / gravity) * h;
    slosh.x += slosh.vx * h;
    slosh.z += slosh.vz * h;
  }
  const tilt = Math.hypot(slosh.x, slosh.z);
  if (tilt > MAX_TILT) {
    slosh.x *= MAX_TILT / tilt;
    slosh.z *= MAX_TILT / tilt;
    slosh.vx *= 0.5;
    slosh.vz *= 0.5;
  }
}

/** Kick the surface, as a tap or the reaction of a spray does. */
export function kickSlosh(slosh: Slosh, vx: number, vz: number): void {
  slosh.vx += vx;
  slosh.vz += vz;
}

/** Unit surface normal, in world space: it leans away from the side the surface rises toward. */
export function surfaceNormal(slosh: Pick<Slosh, "x" | "z">): [number, number, number] {
  const nx = 0 - Math.sin(slosh.x);
  const nz = 0 - Math.sin(slosh.z);
  const ny = Math.sqrt(Math.max(0, 1 - nx * nx - nz * nz));
  return [nx, ny, nz];
}

/**
 * A ring of capillary ripples spreading from the middle after a tap: amplitude decays
 * exponentially; phase advances at the ripple's angular frequency.
 */
export type Ripple = { amplitude: number; phase: number };

export function stepRipple(ripple: Ripple, dt: number, frequency = 26, decay = 3.2): void {
  ripple.amplitude *= Math.exp(-decay * dt);
  if (ripple.amplitude < 1e-4) ripple.amplitude = 0;
  ripple.phase += frequency * dt;
}

/** A critically damped spring toward a target: used for the pour and the pump actuator. */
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
