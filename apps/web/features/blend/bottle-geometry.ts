/**
 * Shape and physics of the round cologne bottle, as plain numbers so they can be tested without
 * WebGL. Profiles are [radius, height] pairs that the scene spins into lathe geometry.
 *
 * One scene unit is about 5 cm, so the bottle is a 14 cm flacon with a heavy glass base.
 */

export type ProfilePoint = readonly [r: number, y: number];

export const BOTTLE = {
  /** Outer radius of the round body: a tall apothecary cylinder. */
  radius: 0.66,
  /** Outer bottom of the glass. */
  base: -1.3,
  /** How far the underside is hollowed, so the glass stands on a ring. */
  punt: 0.05,
  /** Radius of the ring it stands on. */
  foot: 0.47,
  /** Rounded heel where the base meets the wall. */
  heel: 0.13,
  /** Height at which the wall starts to curve into the shoulder. */
  shoulder: 0.56,
  /** Height of the top of the shoulder, where the neck starts. */
  neckBase: 0.86,
  neckRadius: 0.36,
  /** Where the straight neck meets the rolled lip. */
  lipStart: 1.02,
  /** Outer radius of the rolled lip the cap sits on. */
  lipRadius: 0.405,
  /** Top of the lip, where the cap rests. */
  lipTop: 1.13,
  /** Top of the inner neck, just under the lip's rounded rim. */
  lip: 1.11,
  /** Side wall thickness. */
  wall: 0.07,
  /** Inner floor: the glass under it is the heavy base. */
  floor: -0.97,
  /** Thick glass at the neck: the bore is much narrower than the outside. */
  innerNeckRadius: 0.255,
  /** How soft the shoulder is: 2 is an ellipse, higher is a fuller curve. */
  shoulderPower: 2.4,
} as const;

/** How far a press pushes the atomizer's head down. */
export const ACTUATOR_TRAVEL = 0.06;

const COLLAR_TOP = BOTTLE.lipTop + 0.045;
const HEAD_BOTTOM = COLLAR_TOP + 0.034 + ACTUATOR_TRAVEL + 0.014;

/** The atomizer: a crimped metal collar over the lip, a telescoping stem and a press-button head. */
export const ATOMIZER = {
  collarBottom: BOTTLE.lipStart - 0.025,
  collarTop: COLLAR_TOP,
  collarRadius: BOTTLE.lipRadius + 0.018,
  headBottom: HEAD_BOTTOM,
  headTop: HEAD_BOTTOM + 0.21,
  headRadius: 0.17,
  /** The spray's opening, on the side of the head. */
  nozzle: HEAD_BOTTOM + 0.115,
} as const;

/** Liquid never rises past this height (just into the shoulder), however full the blend is. */
export const MAX_LIQUID_Y = BOTTLE.shoulder + 0.1;

/** Metres per scene unit, used to turn real gravity into scene units. */
export const METRES_PER_UNIT = 0.05;
export const GRAVITY = 9.81 / METRES_PER_UNIT;

function arc(cx: number, cy: number, radius: number, from: number, to: number, steps: number): ProfilePoint[] {
  return Array.from({ length: steps + 1 }, (_, index) => {
    const angle = from + ((to - from) * index) / steps;
    return [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)] as const;
  });
}

/** A quarter superellipse from (outer, bottom) round to (inner, top): the pillowy shoulder. */
function shoulder(inner: number, outer: number, bottom: number, top: number, power: number, steps: number): ProfilePoint[] {
  const exponent = 2 / power;
  return Array.from({ length: steps + 1 }, (_, index) => {
    const t = (index / steps) * (Math.PI / 2);
    return [
      inner + (outer - inner) * Math.cos(t) ** exponent,
      bottom + (top - bottom) * Math.sin(t) ** exponent,
    ] as const;
  });
}

/** The hollowed underside, from its centre out to the ring the bottle stands on. */
function underside(steps = 14): ProfilePoint[] {
  const { base, punt, foot } = BOTTLE;
  return Array.from({ length: steps }, (_, index) => {
    const t = index / steps;
    return [foot * t, base + punt * (1 - t * t) ** 2] as const;
  });
}

/** Outer surface of the glass, from the centre of the base up over the rolled lip. */
export function outerProfile(): ProfilePoint[] {
  const { radius, base, heel, shoulder: s, neckBase, neckRadius, lipStart, lipRadius, lipTop, lip, innerNeckRadius, shoulderPower } = BOTTLE;
  const fillet = 0.05;
  const bead = (lipTop - lipStart) / 2;
  const rim = 0.02;
  return [
    ...underside(),
    ...arc(radius - heel, base + heel, heel, -Math.PI / 2, 0, 14),
    ...shoulder(neckRadius + fillet, radius, s, neckBase, shoulderPower, 40),
    ...arc(neckRadius + fillet, neckBase + fillet, fillet, -Math.PI / 2, -Math.PI, 8).slice(1),
    [neckRadius, lipStart],
    // The rolled lip: out under the bead, round its edge, back in over the top.
    [lipRadius - bead, lipStart + 0.004],
    ...arc(lipRadius - bead, lipStart + bead, bead, -Math.PI / 2, Math.PI / 2, 16).slice(1),
    [innerNeckRadius + rim, lipTop],
    ...arc(innerNeckRadius + rim, lip, rim, Math.PI / 2, Math.PI, 6).slice(1),
  ];
}

/** Inner surface of the glass (the cavity), from the lip down to the centre of the floor. */
export function innerProfile(): ProfilePoint[] {
  const { radius, wall, shoulder: s, neckBase, innerNeckRadius, lip, floor } = BOTTLE;
  const r = radius - wall;
  const corner = 0.12;
  const top = neckBase - wall * 1.3;
  const fillet = 0.05;
  const up: ProfilePoint[] = [
    [0, floor],
    ...arc(r - corner, floor + corner, corner, -Math.PI / 2, 0, 12),
    ...shoulder(innerNeckRadius + fillet, r, s, top, BOTTLE.shoulderPower, 36),
    ...arc(innerNeckRadius + fillet, top + fillet, fillet, -Math.PI / 2, -Math.PI, 6).slice(1),
    [innerNeckRadius, lip],
  ];
  return up.reverse();
}

/** The whole glass as one closed solid: up the outside, over the lip, down the inside. */
export function glassProfile(): ProfilePoint[] {
  // Drop repeated points where the outside meets the inside: a zero-length step would give
  // the lathe an undefined normal there.
  return [...outerProfile(), ...innerProfile()].filter(
    (point, index, all) => index === 0 || Math.hypot(point[0] - all[index - 1][0], point[1] - all[index - 1][1]) > 1e-6,
  );
}

/** The liquid's outline: the cavity inset a hair so the liquid sits inside the glass. */
export function liquidProfile(inset = 0.006): ProfilePoint[] {
  const cavity = innerProfile().slice().reverse();
  const top = cavity[cavity.length - 1][1];
  // Lifted off the floor only where the cavity widens upward (the rounded inner corner), so
  // no point is pushed outside the narrowing shoulder.
  const corner = BOTTLE.floor + 0.13;
  return [
    ...cavity.map(([r, y]) => [Math.max(0, r - inset), y < corner ? y + inset : y] as const),
    [0, top],
  ];
}

/** Cavity radius at a height (0 above the lip or below the floor). */
export function cavityRadiusAt(y: number, profile: readonly ProfilePoint[] = innerProfile().slice().reverse()): number {
  if (y < profile[0][1] || y > profile[profile.length - 1][1]) return 0;
  for (let index = 1; index < profile.length; index += 1) {
    const [r0, y0] = profile[index - 1];
    const [r1, y1] = profile[index];
    if (y >= y0 && y <= y1) return y1 === y0 ? Math.max(r0, r1) : r0 + ((r1 - r0) * (y - y0)) / (y1 - y0);
  }
  return 0;
}

export type VolumeTable = { heights: Float64Array; volumes: Float64Array };

/** Cumulative cavity volume from the floor up, so a volume can be turned into a liquid height. */
export function volumeTable(steps = 400, top = MAX_LIQUID_Y): VolumeTable {
  const profile = innerProfile().slice().reverse();
  const heights = new Float64Array(steps + 1);
  const volumes = new Float64Array(steps + 1);
  const span = top - BOTTLE.floor;
  let previous = Math.PI * cavityRadiusAt(BOTTLE.floor, profile) ** 2;
  for (let index = 1; index <= steps; index += 1) {
    const h = (span * index) / steps;
    const area = Math.PI * cavityRadiusAt(BOTTLE.floor + h, profile) ** 2;
    heights[index] = h;
    volumes[index] = volumes[index - 1] + ((previous + area) / 2) * (span / steps);
    previous = area;
  }
  return { heights, volumes };
}

/** Height above the floor that holds the given volume. */
export function heightForVolume(table: VolumeTable, volume: number): number {
  const { heights, volumes } = table;
  const last = volumes.length - 1;
  if (volume <= 0) return 0;
  if (volume >= volumes[last]) return heights[last];
  let low = 0;
  let high = last;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (volumes[mid] < volume) low = mid;
    else high = mid;
  }
  const t = (volume - volumes[low]) / (volumes[high] - volumes[low] || 1);
  return heights[low] + (heights[high] - heights[low]) * t;
}

/** Liquid level above the floor for a symbolic fill: nothing at all when the blend is empty. */
export function liquidLevel(table: VolumeTable, fill: number): number {
  return heightForVolume(table, table.volumes[table.volumes.length - 1] * Math.max(0, Math.min(1, fill)));
}

/**
 * Keeps the amount of liquid constant while the bottle leans. The surface stays level in the
 * world, so in the leaning cavity it cuts each round slice along a chord; this finds where it
 * must cross the bottle's axis for the liquid under it to have the volume that was poured.
 */
export class TiltedCavity {
  private readonly radii: Float64Array;
  private readonly slice: number;
  private readonly top: number;
  private readonly slices: number;

  constructor(slices = 160) {
    this.slices = slices;
    const profile = innerProfile().slice().reverse();
    this.top = BOTTLE.lip - BOTTLE.floor;
    this.slice = this.top / slices;
    this.radii = Float64Array.from({ length: slices }, (_, index) => cavityRadiusAt(BOTTLE.floor + (index + 0.5) * this.slice, profile));
  }

  /** Volume below a level surface crossing the axis at `height` in a bottle leaning by `tilt` radians. */
  volumeBelow(height: number, tilt: number): number {
    const lean = Math.tan(Math.min(1.2, Math.abs(tilt)));
    let volume = 0;
    for (let index = 0; index < this.slices; index += 1) {
      const r = this.radii[index];
      const above = (index + 0.5) * this.slice - height;
      // Blend across the slice the surface passes through, so the volume varies smoothly.
      if (lean * r < this.slice) {
        volume += Math.PI * r * r * this.slice * Math.max(0, Math.min(1, 0.5 - above / this.slice));
        continue;
      }
      const d = Math.max(-r, Math.min(r, above / lean));
      volume += (r * r * Math.acos(d / r) - d * Math.sqrt(Math.max(0, r * r - d * d))) * this.slice;
    }
    return volume;
  }

  /** Where the surface crosses the axis, given the level the same liquid has standing upright. */
  heightFor(upright: number, tilt: number): number {
    if (upright <= 0 || Math.abs(tilt) < 1e-4) return upright;
    const volume = this.volumeBelow(upright, 0);
    let low = -BOTTLE.radius;
    let high = this.top;
    for (let step = 0; step < 22; step += 1) {
      const middle = (low + high) / 2;
      if (this.volumeBelow(middle, tilt) < volume) low = middle;
      else high = middle;
    }
    return (low + high) / 2;
  }
}

/**
 * First sloshing mode of liquid in an upright round tank (rad/s):
 * ω² = (g·ξ/R)·tanh(ξ·h/R), with ξ = 1.8412, the first root of J1'.
 */
export function sloshFrequency(radius: number, depth: number, gravity = GRAVITY): number {
  const xi = 1.8412;
  return Math.sqrt(((gravity * xi) / radius) * Math.tanh((xi * Math.max(depth, 0.02)) / radius));
}
