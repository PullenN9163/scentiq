/**
 * The stills' camera (scripts/bottles/render.py), so the live bottle lies exactly over its picture:
 * a 100 mm lens on a 24 mm tall sensor, a little above the middle, with a little air around.
 */
export const ASPECT = 3 / 4;
export const FOV = (2 * Math.atan(12 / 100) * 180) / Math.PI;
export const RISE = 0.045;

export type Bounds = { low: readonly [number, number, number]; high: readonly [number, number, number] };

export function boundsOf(meshes: readonly { positions: ArrayLike<number> }[]): Bounds {
  const low: [number, number, number] = [Infinity, Infinity, Infinity];
  const high: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const { positions } of meshes) {
    for (let index = 0; index < positions.length; index += 1) {
      const axis = index % 3;
      if (positions[index] < low[axis]) low[axis] = positions[index];
      if (positions[index] > high[axis]) high[axis] = positions[index];
    }
  }
  return { low, high };
}

/** How far back the camera stands, in the same unit as the bounds. */
export function distanceFor({ low, high }: Bounds): number {
  const need = Math.max((high[1] - low[1]) * 1.05, ((high[0] - low[0]) * 1.06) / ASPECT);
  return (need * 100) / 24 + high[2] - low[2];
}
