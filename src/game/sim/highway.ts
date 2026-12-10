// Closed-loop highway path with gentle hills, curvature metrics, and city grid constants.
// Pure TypeScript: no React, no three.js.

export interface PathSample {
  s: number;
  x: number;
  y: number;
  z: number;
  /** Horizontal heading in radians; 0 faces +Z, positive turns toward +X. */
  heading: number;
  /** Vertical slope dy/ds. */
  slope: number;
  /** Signed horizontal curvature d(heading)/ds (rad/m). */
  curvature: number;
  /** Unit forward vector in XZ. */
  tx: number;
  tz: number;
  /** Unit right vector in XZ (driver's right when facing forward). */
  rx: number;
  rz: number;
}

export interface HighwayPath {
  tileLength: number;
  tileCount: number;
  totalLength: number;
  step: number;
  samples: PathSample[];
}

export const CITY_Y = 0.8;
export const STREET_X_ARMS = [-140, 0, 140] as const;
export const STREET_Z_ARMS = [-160, 0, 160] as const;
export const ROUNDABOUT_INNER_R = 12;
export const ROUNDABOUT_OUTER_R = 26;

function rawLoopPoint(t: number): { x: number; z: number } {
  // Start t=0 at the West straightaway (-X, 0) heading +Z so spawn sits cleanly on a straightaway.
  const angle = t + Math.PI * 1.5;
  return {
    x: 340 * Math.sin(angle) + 45 * Math.sin(3 * angle),
    z: 420 * Math.cos(angle) - 35 * Math.cos(3 * angle),
  };
}

/**
 * Builds a smooth closed highway loop whose exact arc length equals `tileLength * tileCount`.
 * Hills dip smoothly to `CITY_Y` with zero slope at the 4 cardinal branch junctions (0, N/4, N/2, 3N/4).
 */
export function createHighwayPath(tileLength: number, tileCount: number, step = 0.5): HighwayPath {
  const totalLength = tileLength * tileCount;
  const denseN = 4000;
  const rawPts: { x: number; z: number; t: number }[] = [];
  const cumLen = new Float64Array(denseN + 1);

  for (let i = 0; i <= denseN; i++) {
    const t = (i / denseN) * Math.PI * 2;
    const p = rawLoopPoint(t);
    rawPts.push({ x: p.x, z: p.z, t });
    if (i > 0) {
      const prev = rawPts[i - 1]!;
      cumLen[i] = cumLen[i - 1]! + Math.hypot(p.x - prev.x, p.z - prev.z);
    }
  }

  const rawPerim = cumLen[denseN]!;
  const scale = totalLength / rawPerim;
  const count = Math.max(8, Math.round(totalLength / step));
  const ds = totalLength / count;

  // Resample at uniform arc-length intervals along the closed loop
  const xz: { x: number; z: number; y: number }[] = [];
  let cursor = 0;
  for (let i = 0; i < count; i++) {
    const targetRaw = (i * ds) / scale;
    while (cursor < denseN - 1 && cumLen[cursor + 1]! < targetRaw) cursor++;
    const segStart = cumLen[cursor]!;
    const segEnd = cumLen[cursor + 1]!;
    const alpha = segEnd > segStart ? (targetRaw - segStart) / (segEnd - segStart) : 0;
    const a = rawPts[cursor]!;
    const b = rawPts[cursor + 1]!;
    const x = (a.x + (b.x - a.x) * alpha) * scale;
    const z = (a.z + (b.z - a.z) * alpha) * scale;
    const theta = (i / count) * Math.PI * 2;
    // Flat (y = CITY_Y, slope = 0) at the 4 cardinal arterial junctions (theta = 0, pi/2, pi, 3pi/2),
    // rolling smoothly up to +11 m hills on the 4 sweeping curved stretches between them.
    const y = CITY_Y + 5.5 * (1 - Math.cos(4 * theta));
    xz.push({ x, y, z });
  }

  const samples: PathSample[] = [];
  for (let i = 0; i < count; i++) {
    const prev = xz[(i - 1 + count) % count]!;
    const curr = xz[i]!;
    const next = xz[(i + 1) % count]!;
    const dx = next.x - prev.x;
    const dz = next.z - prev.z;
    const heading = Math.atan2(dx, dz);
    const tx = Math.sin(heading);
    const tz = Math.cos(heading);
    const rx = -tz;
    const rz = tx;
    const span = Math.hypot(dx, dz) || ds * 2;
    const slope = (next.y - prev.y) / span;

    const dx1 = curr.x - prev.x;
    const dz1 = curr.z - prev.z;
    const dx2 = next.x - curr.x;
    const dz2 = next.z - curr.z;
    const dHeading = Math.atan2(dx1 * dz2 - dz1 * dx2, dx1 * dx2 + dz1 * dz2);
    const curvature = dHeading / Math.max(1e-4, ds);

    samples.push({
      s: i * ds,
      x: curr.x,
      y: curr.y,
      z: curr.z,
      heading,
      slope,
      curvature,
      tx,
      tz,
      rx,
      rz,
    });
  }

  // Append closing sample at s = totalLength identical to samples[0]
  const first = samples[0]!;
  samples.push({ ...first, s: totalLength });

  return { tileLength, tileCount, totalLength, step: ds, samples };
}

function wrapAngleLerp(a: number, b: number, t: number): number {
  const diff = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + diff * t;
}

export function samplePath(path: HighwayPath, rawS: number): PathSample {
  const len = path.totalLength;
  const s = ((rawS % len) + len) % len;
  const idxFloat = s / path.step;
  const count = path.samples.length - 1;
  const i0 = Math.min(count - 1, Math.max(0, Math.floor(idxFloat)));
  const t = idxFloat - i0;
  const a = path.samples[i0]!;
  const b = path.samples[i0 + 1]!;
  const heading = wrapAngleLerp(a.heading, b.heading, t);
  const tx = Math.sin(heading);
  const tz = Math.cos(heading);
  return {
    s,
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
    heading,
    slope: a.slope + (b.slope - a.slope) * t,
    curvature: a.curvature + (b.curvature - a.curvature) * t,
    tx,
    tz,
    rx: -tz,
    rz: tx,
  };
}

/** Spawns a vehicle at arc-length `s` and lateral offset `laneOffset` (+ is driver's right). */
export function getLaneSpawn(path: HighwayPath, s: number, laneOffset: number) {
  const p = samplePath(path, s);
  return {
    x: p.x + p.rx * laneOffset,
    z: p.z + p.rz * laneOffset,
    yaw: p.heading,
  };
}

/** Finds the closest centerline sample index on the loop for a world (x, z) point. */
export function isInsideHighwayLoop(
  path: HighwayPath,
  x: number,
  z: number,
  innerMargin = 0,
): boolean {
  let bestDistSq = Infinity;
  let bestSample = path.samples[0]!;
  // Step by 4 samples (~2 m) for fast spatial check
  for (let i = 0; i < path.samples.length - 1; i += 4) {
    const p = path.samples[i]!;
    const dx = x - p.x;
    const dz = z - p.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      bestSample = p;
    }
  }
  // Signed lateral distance along R (+ is outside the clockwise loop, - is inside)
  const lateral = (x - bestSample.x) * bestSample.rx + (z - bestSample.z) * bestSample.rz;
  return lateral < -innerMargin;
}

export const GARAGE_HIGHWAY_S = 44;

export interface GarageSpec {
  highwayS: number;
  roadX: number;
  roadZ: number;
  baseY: number;
  /** Outward unit vector from highway center into the garage bay. */
  inX: number;
  inZ: number;
  /** Tangent along highway (+Z near spawn). */
  tx: number;
  tz: number;
  /** Yaw facing straight out of the garage door toward the highway. */
  doorYaw: number;
  /** Center of the glowing forecourt trigger pad. */
  triggerX: number;
  triggerZ: number;
  triggerRadius: number;
  /** Center parking spot inside the workshop bay. */
  bayX: number;
  bayZ: number;
  /** Yaw of the car parked inside the bay (facing out toward the door). */
  bayCarYaw: number;
}

export function getGarageSpec(path: HighwayPath): GarageSpec {
  const p = samplePath(path, GARAGE_HIGHWAY_S);
  const inX = p.rx;
  const inZ = p.rz;
  const doorYaw = Math.atan2(-inX, -inZ);
  return {
    highwayS: GARAGE_HIGHWAY_S,
    roadX: p.x,
    roadZ: p.z,
    baseY: p.y,
    inX,
    inZ,
    tx: p.tx,
    tz: p.tz,
    doorYaw,
    triggerX: p.x + inX * 15.8,
    triggerZ: p.z + inZ * 15.8,
    triggerRadius: 3.6,
    bayX: p.x + inX * 25.4,
    bayZ: p.z + inZ * 25.4,
    bayCarYaw: doorYaw,
  };
}
