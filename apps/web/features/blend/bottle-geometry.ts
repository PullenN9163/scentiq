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
  floor: -0.92,
  /** Thick glass at the neck: the bore is much narrower than the outside. */
  innerNeckRadius: 0.255,
  /** How soft the shoulder is: 2 is an ellipse, higher is a fuller curve. */
  shoulderPower: 2.4,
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

/** Outer surface of the glass, from the centre of the base up over the rolled lip. */
export function outerProfile(): ProfilePoint[] {
  const { radius, base, heel, shoulder: s, neckBase, neckRadius, lipStart, lipRadius, lipTop, lip, innerNeckRadius, shoulderPower } = BOTTLE;
  const fillet = 0.05;
  const bead = (lipTop - lipStart) / 2;
  const rim = 0.02;
  return [
    [0, base],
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

/**
 * Liquid level and the band boundaries, as heights above the floor. Each scent fills its share
 * of the poured volume, so a band in the narrow shoulder is taller than one in the body.
 */
export function liquidLevels(table: VolumeTable, fill: number, shares: readonly number[]): { level: number; bands: number[] } {
  const full = table.volumes[table.volumes.length - 1];
  const poured = full * Math.max(0.04, Math.min(1, fill));
  let running = 0;
  const bands = shares.map((share) => {
    running += share;
    return heightForVolume(table, poured * Math.min(1, running));
  });
  return { level: heightForVolume(table, poured), bands };
}

/**
 * First sloshing mode of liquid in an upright round tank (rad/s):
 * ω² = (g·ξ/R)·tanh(ξ·h/R), with ξ = 1.8412, the first root of J1'.
 */
export function sloshFrequency(radius: number, depth: number, gravity = GRAVITY): number {
  const xi = 1.8412;
  return Math.sqrt(((gravity * xi) / radius) * Math.tanh((xi * Math.max(depth, 0.02)) / radius));
}
