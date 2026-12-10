// 2D solid and breakable obstacle collision solver. Pure TypeScript: no React, no three.js.
import type { CarState } from "./car";

/** Speed threshold (40 km/h in m/s) at or above which streetlamps and signs break loose. */
export const BREAK_SPEED_MS = 40 / 3.6;

/** Longitudinal offset (metres) of the car's front/rear bumper collision circles. */
const BUMPER_OFFSET = 1.15;
/** Effective half-width collision radius (metres) of the Porsche body. */
const CAR_RADIUS = 0.92;
const CELL_SIZE = 24;

export interface SolidBox {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

export interface SolidCircle {
  x: number;
  z: number;
  r: number;
}

export interface SolidSegment {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  r: number;
  minY?: number;
  maxY?: number;
}

export interface BreakableProp {
  id: number;
  kind: "lamp" | "sign" | "bollard";
  x: number;
  y: number;
  z: number;
  yaw: number;
  radius: number;
  height: number;
  broken: boolean;
}

export interface CollisionEvent {
  kind: "solid" | "pole_solid" | "pole_break";
  propId?: number;
  propKind?: "lamp" | "sign" | "bollard";
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
  impactSpeed: number;
  carVx: number;
  carVz: number;
}

interface GridCell {
  boxes: number[];
  circles: number[];
  segments: number[];
  props: number[];
}

export interface WorldColliders {
  boxes: SolidBox[];
  circles: SolidCircle[];
  segments: SolidSegment[];
  props: BreakableProp[];
  grid: Map<string, GridCell>;
}

export function createWorldColliders(): WorldColliders {
  return {
    boxes: [],
    circles: [],
    segments: [],
    props: [],
    grid: new Map(),
  };
}

function cellKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

function ensureCell(grid: Map<string, GridCell>, cx: number, cz: number): GridCell {
  const key = cellKey(cx, cz);
  let cell = grid.get(key);
  if (!cell) {
    cell = { boxes: [], circles: [], segments: [], props: [] };
    grid.set(key, cell);
  }
  return cell;
}

function insertSpan(
  grid: Map<string, GridCell>,
  minX: number,
  minZ: number,
  maxX: number,
  maxZ: number,
  add: (cell: GridCell) => void,
) {
  const x0 = Math.floor(minX / CELL_SIZE);
  const x1 = Math.floor(maxX / CELL_SIZE);
  const z0 = Math.floor(minZ / CELL_SIZE);
  const z1 = Math.floor(maxZ / CELL_SIZE);
  for (let cx = x0; cx <= x1; cx++) {
    for (let cz = z0; cz <= z1; cz++) {
      add(ensureCell(grid, cx, cz));
    }
  }
}

export function addSolidBox(w: WorldColliders, box: SolidBox): void {
  const idx = w.boxes.length;
  w.boxes.push(box);
  insertSpan(w.grid, box.minX, box.minZ, box.maxX, box.maxZ, (c) => c.boxes.push(idx));
}

export function addSolidCircle(w: WorldColliders, circle: SolidCircle): void {
  const idx = w.circles.length;
  w.circles.push(circle);
  insertSpan(
    w.grid,
    circle.x - circle.r,
    circle.z - circle.r,
    circle.x + circle.r,
    circle.z + circle.r,
    (c) => c.circles.push(idx),
  );
}

export function addSolidSegment(w: WorldColliders, seg: SolidSegment): void {
  const idx = w.segments.length;
  w.segments.push(seg);
  insertSpan(
    w.grid,
    Math.min(seg.ax, seg.bx) - seg.r,
    Math.min(seg.az, seg.bz) - seg.r,
    Math.max(seg.ax, seg.bx) + seg.r,
    Math.max(seg.az, seg.bz) + seg.r,
    (c) => c.segments.push(idx),
  );
}

export function addBreakableProp(
  w: WorldColliders,
  prop: Omit<BreakableProp, "id" | "broken">,
): number {
  const id = w.props.length;
  const full: BreakableProp = { ...prop, id, broken: false };
  w.props.push(full);
  insertSpan(
    w.grid,
    full.x - full.radius,
    full.z - full.radius,
    full.x + full.radius,
    full.z + full.radius,
    (c) => c.props.push(id),
  );
  return id;
}

interface Hit {
  nx: number;
  nz: number;
  depth: number;
}

function hitCirclePoint(
  cx: number,
  cz: number,
  cr: number,
  px: number,
  pz: number,
  pr: number,
): Hit | null {
  const dx = cx - px;
  const dz = cz - pz;
  const distSq = dx * dx + dz * dz;
  const minD = cr + pr;
  if (distSq >= minD * minD) return null;
  const dist = Math.sqrt(distSq);
  if (dist > 1e-6) {
    return { nx: dx / dist, nz: dz / dist, depth: minD - dist };
  }
  return { nx: 0, nz: 1, depth: minD };
}

function hitCircleBox(cx: number, cz: number, cr: number, b: SolidBox): Hit | null {
  const qx = Math.min(b.maxX, Math.max(b.minX, cx));
  const qz = Math.min(b.maxZ, Math.max(b.minZ, cz));
  const dx = cx - qx;
  const dz = cz - qz;
  const distSq = dx * dx + dz * dz;
  if (distSq >= cr * cr) return null;

  if (distSq > 1e-8) {
    const dist = Math.sqrt(distSq);
    return { nx: dx / dist, nz: dz / dist, depth: cr - dist };
  }

  // Center is inside the box: push out toward the nearest face
  const dLeft = cx - b.minX;
  const dRight = b.maxX - cx;
  const dTop = cz - b.minZ;
  const dBottom = b.maxZ - cz;
  const minEdge = Math.min(dLeft, dRight, dTop, dBottom);
  if (minEdge === dLeft) return { nx: -1, nz: 0, depth: cr + dLeft };
  if (minEdge === dRight) return { nx: 1, nz: 0, depth: cr + dRight };
  if (minEdge === dTop) return { nx: 0, nz: -1, depth: cr + dTop };
  return { nx: 0, nz: 1, depth: cr + dBottom };
}

function hitCircleSegment(cx: number, cz: number, cr: number, seg: SolidSegment): Hit | null {
  const abx = seg.bx - seg.ax;
  const abz = seg.bz - seg.az;
  const abLenSq = abx * abx + abz * abz;
  let t = 0;
  if (abLenSq > 1e-8) {
    t = Math.min(1, Math.max(0, ((cx - seg.ax) * abx + (cz - seg.az) * abz) / abLenSq));
  }
  return hitCirclePoint(cx, cz, cr, seg.ax + abx * t, seg.az + abz * t, seg.r);
}

function applySolidImpulse(
  s: CarState,
  hit: Hit,
  fx: number,
  fz: number,
  bounceRestitution: number,
  slideFriction: number,
): number {
  s.x += hit.nx * (hit.depth + 0.004);
  s.z += hit.nz * (hit.depth + 0.004);

  const vn = s.vx * hit.nx + s.vz * hit.nz;
  if (vn >= 0) return 0;

  const impactSpeed = -vn;
  const tx = -hit.nz;
  const tz = hit.nx;
  const vt = s.vx * tx + s.vz * tz;

  const newVn = impactSpeed > 1.8 ? impactSpeed * bounceRestitution : 0;
  const frictionScale = impactSpeed > 3 ? slideFriction : 0.985;
  const newVt = vt * frictionScale;

  s.vx = tx * newVt + hit.nx * newVn;
  s.vz = tz * newVt + hit.nz * newVn;
  s.speed = s.vx * fx + s.vz * fz;
  return impactSpeed;
}

const _seenBoxes = new Set<number>();
const _seenCircles = new Set<number>();
const _seenSegments = new Set<number>();
const _seenProps = new Set<number>();

/**
 * Resolves collisions between the car and all solid buildings, tree trunks, guardrails,
 * and speed-dependent breakable streetlamps & road signs.
 */
export function resolveCarCollisions(s: CarState, w: WorldColliders): CollisionEvent[] {
  const events: CollisionEvent[] = [];
  const fx = Math.sin(s.yaw);
  const fz = Math.cos(s.yaw);

  // Gather candidate collider indices from the 3x3 grid cells around the car
  _seenBoxes.clear();
  _seenCircles.clear();
  _seenSegments.clear();
  _seenProps.clear();

  const cx = Math.floor(s.x / CELL_SIZE);
  const cz = Math.floor(s.z / CELL_SIZE);
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      const cell = w.grid.get(cellKey(cx + dx, cz + dz));
      if (!cell) continue;
      for (const id of cell.boxes) _seenBoxes.add(id);
      for (const id of cell.circles) _seenCircles.add(id);
      for (const id of cell.segments) _seenSegments.add(id);
      for (const id of cell.props) _seenProps.add(id);
    }
  }

  // 1. Check speed-dependent breakable streetlamps & road signs
  for (const pid of _seenProps) {
    const prop = w.props[pid]!;
    if (prop.broken) continue;
    // Only collide if vertically overlapping the pole/sign height
    if (s.y > prop.y + prop.height || s.y + 1.5 < prop.y - 0.5) continue;

    let bestHit: Hit | null = null;
    for (const sign of [1, -1]) {
      const bx = s.x + fx * BUMPER_OFFSET * sign;
      const bz = s.z + fz * BUMPER_OFFSET * sign;
      const h = hitCirclePoint(bx, bz, CAR_RADIUS, prop.x, prop.z, prop.radius);
      if (h && (!bestHit || h.depth > bestHit.depth)) {
        bestHit = h;
      }
    }
    if (!bestHit) continue;

    const carSpeed = Math.hypot(s.vx, s.vz);
    if (carSpeed >= BREAK_SPEED_MS) {
      prop.broken = true;
      const impactVx = s.vx;
      const impactVz = s.vz;
      // High speed (>= 40 km/h): smash through cleanly with slight momentum loss
      s.vx *= 0.9;
      s.vz *= 0.9;
      s.speed = s.vx * fx + s.vz * fz;
      events.push({
        kind: "pole_break",
        propId: prop.id,
        propKind: prop.kind,
        x: prop.x,
        y: prop.y,
        z: prop.z,
        nx: bestHit.nx,
        nz: bestHit.nz,
        impactSpeed: carSpeed,
        carVx: impactVx,
        carVz: impactVz,
      });
    } else {
      // Low speed (< 40 km/h): solid bump / stop & slight bounce back
      const impact = applySolidImpulse(s, bestHit, fx, fz, 0.28, 0.78);
      if (impact > 0.25) {
        events.push({
          kind: "pole_solid",
          propId: prop.id,
          propKind: prop.kind,
          x: prop.x,
          y: prop.y,
          z: prop.z,
          nx: bestHit.nx,
          nz: bestHit.nz,
          impactSpeed: impact,
          carVx: s.vx,
          carVz: s.vz,
        });
      }
    }
  }

  // 2. Check solid buildings, trees, parked cars, monument, and guardrails (2 passes for crisp corners)
  let maxSolidImpact = 0;
  let strongHit: Hit | null = null;

  for (let pass = 0; pass < 2; pass++) {
    for (const bid of _seenBoxes) {
      const box = w.boxes[bid]!;
      for (const sign of [1, -1]) {
        const bx = s.x + fx * BUMPER_OFFSET * sign;
        const bz = s.z + fz * BUMPER_OFFSET * sign;
        const h = hitCircleBox(bx, bz, CAR_RADIUS, box);
        if (!h) continue;
        const impact = applySolidImpulse(s, h, fx, fz, 0.22, 0.91);
        if (impact > maxSolidImpact) {
          maxSolidImpact = impact;
          strongHit = h;
        }
      }
    }

    for (const cid of _seenCircles) {
      const circle = w.circles[cid]!;
      for (const sign of [1, -1]) {
        const bx = s.x + fx * BUMPER_OFFSET * sign;
        const bz = s.z + fz * BUMPER_OFFSET * sign;
        const h = hitCirclePoint(bx, bz, CAR_RADIUS, circle.x, circle.z, circle.r);
        if (!h) continue;
        const impact = applySolidImpulse(s, h, fx, fz, 0.25, 0.9);
        if (impact > maxSolidImpact) {
          maxSolidImpact = impact;
          strongHit = h;
        }
      }
    }

    for (const sid of _seenSegments) {
      const seg = w.segments[sid]!;
      if (seg.minY !== undefined && s.y + 1.5 < seg.minY) continue;
      if (seg.maxY !== undefined && s.y > seg.maxY) continue;
      for (const sign of [1, -1]) {
        const bx = s.x + fx * BUMPER_OFFSET * sign;
        const bz = s.z + fz * BUMPER_OFFSET * sign;
        const h = hitCircleSegment(bx, bz, CAR_RADIUS, seg);
        if (!h) continue;
        const impact = applySolidImpulse(s, h, fx, fz, 0.25, 0.93);
        if (impact > maxSolidImpact) {
          maxSolidImpact = impact;
          strongHit = h;
        }
      }
    }
  }

  if (strongHit && maxSolidImpact > 1.2) {
    events.push({
      kind: "solid",
      x: s.x,
      y: s.y,
      z: s.z,
      nx: strongHit.nx,
      nz: strongHit.nz,
      impactSpeed: maxSolidImpact,
      carVx: s.vx,
      carVz: s.vz,
    });
  }

  return events;
}

/**
 * Checks whether the car passed closely beside an obstacle at high speed without colliding,
 * returning an identifier key and surface clearance distance in metres.
 */
export function checkNearMiss(
  s: CarState,
  w: WorldColliders,
  maxClearance = 1.65,
): { key: string; dist: number } | null {
  if (Math.hypot(s.vx, s.vz) < 20) return null;

  _seenBoxes.clear();
  _seenCircles.clear();
  _seenProps.clear();

  const cx = Math.floor(s.x / CELL_SIZE);
  const cz = Math.floor(s.z / CELL_SIZE);
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      const cell = w.grid.get(cellKey(cx + dx, cz + dz));
      if (!cell) continue;
      for (const id of cell.boxes) _seenBoxes.add(id);
      for (const id of cell.circles) _seenCircles.add(id);
      for (const id of cell.props) _seenProps.add(id);
    }
  }

  let bestKey = "";
  let bestClearance = maxClearance;
  const maxBodyR = CAR_RADIUS + 0.15;

  for (const pid of _seenProps) {
    const p = w.props[pid]!;
    if (p.broken) continue;
    const d = Math.hypot(s.x - p.x, s.z - p.z) - p.radius - maxBodyR;
    if (d > 0.05 && d < bestClearance) {
      bestClearance = d;
      bestKey = `prop:${pid}`;
    }
  }

  for (const cid of _seenCircles) {
    const c = w.circles[cid]!;
    const d = Math.hypot(s.x - c.x, s.z - c.z) - c.r - maxBodyR;
    if (d > 0.05 && d < bestClearance) {
      bestClearance = d;
      bestKey = `circle:${cid}`;
    }
  }

  for (const bid of _seenBoxes) {
    const b = w.boxes[bid]!;
    const qx = Math.min(b.maxX, Math.max(b.minX, s.x));
    const qz = Math.min(b.maxZ, Math.max(b.minZ, s.z));
    const d = Math.hypot(s.x - qx, s.z - qz) - maxBodyR;
    if (d > 0.05 && d < bestClearance) {
      bestClearance = d;
      bestKey = `box:${bid}`;
    }
  }

  return bestKey ? { key: bestKey, dist: bestClearance } : null;
}
