// Height grid built from the terrain triangles. Pure TypeScript: no React, no three.js.
// The car reads ground height from this grid, so drawn terrain and collision share one source.

export interface HeightField {
  minX: number;
  minZ: number;
  cell: number;
  nx: number;
  nz: number;
  /** Height per grid node, row-major (z * nx + x). -Infinity where there is no ground. */
  data: Float32Array;
}

export function createHeightField(
  minX: number,
  minZ: number,
  maxX: number,
  maxZ: number,
  cell: number,
): HeightField {
  const nx = Math.ceil((maxX - minX) / cell) + 1;
  const nz = Math.ceil((maxZ - minZ) / cell) + 1;
  return { minX, minZ, cell, nx, nz, data: new Float32Array(nx * nz).fill(-Infinity) };
}

/**
 * Writes the highest surface of every triangle into the grid.
 * `positions` holds world-space xyz triples; `index` holds triangle corner indices, or null for
 * unindexed triangles.
 */
export function rasterizeTriangles(
  field: HeightField,
  positions: ArrayLike<number>,
  index: ArrayLike<number> | null,
): void {
  const { minX, minZ, cell, nx, nz, data } = field;
  const count = index ? index.length : positions.length / 3;
  const EPS = -1e-4;
  for (let t = 0; t + 2 < count; t += 3) {
    const a = (index ? index[t]! : t) * 3;
    const b = (index ? index[t + 1]! : t + 1) * 3;
    const c = (index ? index[t + 2]! : t + 2) * 3;
    const ax = positions[a]!,
      ay = positions[a + 1]!,
      az = positions[a + 2]!;
    const bx = positions[b]!,
      by = positions[b + 1]!,
      bz = positions[b + 2]!;
    const cx = positions[c]!,
      cy = positions[c + 1]!,
      cz = positions[c + 2]!;

    const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(det) < 1e-12) continue; // vertical or degenerate triangle

    const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - minX) / cell));
    const i1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx, cx) - minX) / cell));
    const j0 = Math.max(0, Math.ceil((Math.min(az, bz, cz) - minZ) / cell));
    const j1 = Math.min(nz - 1, Math.floor((Math.max(az, bz, cz) - minZ) / cell));

    for (let j = j0; j <= j1; j++) {
      const pz = minZ + j * cell;
      for (let i = i0; i <= i1; i++) {
        const px = minX + i * cell;
        const u = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / det;
        const v = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / det;
        const w = 1 - u - v;
        if (u < EPS || v < EPS || w < EPS) continue;
        const h = u * ay + v * by + w * cy;
        const k = j * nx + i;
        if (h > data[k]!) data[k] = h;
      }
    }
  }
}

/** Fills single missing nodes that sit between covered ones (rounding gaps on triangle edges). */
export function fillHoles(field: HeightField): void {
  const { nx, nz, data } = field;
  const src = data.slice();
  for (let j = 1; j < nz - 1; j++) {
    for (let i = 1; i < nx - 1; i++) {
      const k = j * nx + i;
      if (src[k]! !== -Infinity) continue;
      let sum = 0;
      let n = 0;
      for (const o of [-1, 1, -nx, nx]) {
        const h = src[k + o]!;
        if (h !== -Infinity) {
          sum += h;
          n++;
        }
      }
      if (n >= 3) data[k] = sum / n;
    }
  }
}

/** Ground height at a world position, or null where there is no ground. */
export function sampleHeight(field: HeightField, x: number, z: number): number | null {
  const { minX, minZ, cell, nx, nz, data } = field;
  const gx = (x - minX) / cell;
  const gz = (z - minZ) / cell;
  if (!(gx >= 0 && gz >= 0 && gx <= nx - 1 && gz <= nz - 1)) return null;
  const i = Math.min(Math.floor(gx), nx - 2);
  const j = Math.min(Math.floor(gz), nz - 2);
  const fx = gx - i;
  const fz = gz - j;
  const k = j * nx + i;
  const h00 = data[k]!,
    h10 = data[k + 1]!,
    h01 = data[k + nx]!,
    h11 = data[k + nx + 1]!;
  if (h00 === -Infinity || h10 === -Infinity || h01 === -Infinity || h11 === -Infinity) return null;
  return (h00 * (1 - fx) + h10 * fx) * (1 - fz) + (h01 * (1 - fx) + h11 * fx) * fz;
}
