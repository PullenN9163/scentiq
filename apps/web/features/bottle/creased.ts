import type { Mesh } from "./solid";

export type Shaded = { positions: Float32Array; normals: Float32Array; uvs: Float32Array | null };

/**
 * Normals that are smooth across curves and sharp across edges: at each corner only the faces
 * within `crease` degrees of this one are blended, weighted by area. Triangles are written out in
 * full, since one point can need a different normal in each.
 */
export function creased(mesh: Mesh & { uvs?: number[] }, crease = 28): Shaded {
  const { positions, indices, uvs } = mesh;
  const faces = indices.length / 3;
  const areas = new Float32Array(faces * 3);
  const units = new Float32Array(faces * 3);
  const counts = new Uint32Array(positions.length / 3 + 1);
  for (let face = 0; face < faces; face += 1) {
    const [a, b, c] = [indices[face * 3] * 3, indices[face * 3 + 1] * 3, indices[face * 3 + 2] * 3];
    const [ux, uy, uz] = [positions[b] - positions[a], positions[b + 1] - positions[a + 1], positions[b + 2] - positions[a + 2]];
    const [vx, vy, vz] = [positions[c] - positions[a], positions[c + 1] - positions[a + 1], positions[c + 2] - positions[a + 2]];
    const normal = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const size = Math.hypot(...normal) || 1;
    for (let axis = 0; axis < 3; axis += 1) {
      areas[face * 3 + axis] = normal[axis];
      units[face * 3 + axis] = normal[axis] / size;
      counts[indices[face * 3 + axis] + 1] += 1;
    }
  }
  for (let point = 1; point < counts.length; point += 1) counts[point] += counts[point - 1];
  const next = counts.slice();
  const around = new Uint32Array(indices.length);
  indices.forEach((point, corner) => { around[next[point]++] = (corner / 3) | 0; });

  const out: Shaded = { positions: new Float32Array(indices.length * 3), normals: new Float32Array(indices.length * 3), uvs: uvs ? new Float32Array(indices.length * 2) : null };
  const limit = Math.cos((crease * Math.PI) / 180);
  indices.forEach((point, corner) => {
    const face = ((corner / 3) | 0) * 3;
    let [x, y, z] = [0, 0, 0];
    for (let index = counts[point]; index < counts[point + 1]; index += 1) {
      const other = around[index] * 3;
      if (units[face] * units[other] + units[face + 1] * units[other + 1] + units[face + 2] * units[other + 2] < limit) continue;
      x += areas[other];
      y += areas[other + 1];
      z += areas[other + 2];
    }
    const size = Math.hypot(x, y, z);
    out.normals.set(size ? [x / size, y / size, z / size] : [0, 1, 0], corner * 3);
    out.positions.set([positions[point * 3], positions[point * 3 + 1], positions[point * 3 + 2]], corner * 3);
    if (uvs) out.uvs!.set([uvs[point * 2], uvs[point * 2 + 1]], corner * 2);
  });
  return out;
}
