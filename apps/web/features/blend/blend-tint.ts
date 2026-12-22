/**
 * The colour of the mixed perfume. Colours of transparent liquids do not average like paint: each
 * scent absorbs some light, and the absorptions add up. So the blend is mixed as optical density
 * (per scene unit of depth), weighted by sprays, and the shader turns depth into colour.
 */

export type Density = [r: number, g: number, b: number];

const linear = (channel: number) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);

/** Every perfume has a trace of warmth, so even a clear one is not plain water. */
const BASE: Density = [0.015, 0.04, 0.11];
/** How much of a colour's plain greyness is removed: perfume is tinted, not murky. */
const CLARITY = 0.98;

/** What a scent of this colour absorbs. Accepts #rgb or #rrggbb; anything else is near clear. */
export function colorDensity(color: string): Density {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())?.[1];
  if (!hex) return [...BASE];
  const full = hex.length === 3 ? [...hex].map((digit) => digit + digit).join("") : hex;
  const absorbed = [0, 2, 4].map((at) => -Math.log(Math.max(0.03, linear(parseInt(full.slice(at, at + 2), 16) / 255))));
  const grey = Math.min(...absorbed) * CLARITY;
  // Softly limited, so one strong colour never turns the liquid opaque.
  return absorbed.map((value, index) => BASE[index] + (value - grey) / (1 + (value - grey) / 5)) as Density;
}

/** The whole blend's density, weighted by each scent's share of the sprays. */
export function blendDensity(parts: readonly { color: string; share: number }[]): Density {
  const total = parts.reduce((sum, part) => sum + Math.max(0, part.share), 0);
  if (total <= 0) return [...BASE];
  const mixed: Density = [0, 0, 0];
  for (const part of parts) {
    const density = colorDensity(part.color);
    for (let channel = 0; channel < 3; channel += 1) mixed[channel] += (density[channel] * Math.max(0, part.share)) / total;
  }
  return mixed;
}

/** Linear colour of white light after `depth` scene units of the liquid. */
export function throughDepth(density: Density, depth: number): Density {
  return density.map((value) => Math.exp(-value * depth)) as Density;
}
