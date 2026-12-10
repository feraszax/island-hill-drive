// Road-following GPS pathfinding & minimap geometry. Pure TypeScript: no React, no three.js.
import {
  CITY_Y,
  getGarageSpec,
  ROUNDABOUT_OUTER_R,
  samplePath,
  STREET_X_ARMS,
  STREET_Z_ARMS,
  type HighwayPath,
} from "./highway";

export interface RoadPoint {
  x: number;
  y: number;
  z: number;
}

export interface RoadNode {
  id: number;
  x: number;
  y: number;
  z: number;
  edges: { to: number; cost: number }[];
}

export interface RoadGraph {
  nodes: RoadNode[];
  highwayLoop: { x: number; z: number }[];
  streets: { x0: number; z0: number; x1: number; z1: number }[];
  garage: { x: number; z: number; triggerX: number; triggerZ: number };
}

function addEdge(nodes: RoadNode[], a: number, b: number) {
  const na = nodes[a]!;
  const nb = nodes[b]!;
  const dist = Math.hypot(nb.x - na.x, nb.z - na.z);
  na.edges.push({ to: b, cost: dist });
  nb.edges.push({ to: a, cost: dist });
}

/** Builds a bidirectional road navigation graph covering the highway loop, city grid, roundabout, and garage. */
export function createRoadGraph(path: HighwayPath, roadTopOffset = 0.08): RoadGraph {
  const nodes: RoadNode[] = [];
  const pushNode = (x: number, y: number, z: number): number => {
    const id = nodes.length;
    nodes.push({ id, x, y, z, edges: [] });
    return id;
  };

  // 1. 48 highway ring nodes (indices 0, 12, 24, 36 are the 4 cardinal junctions)
  const hwCount = 48;
  const hwIds: number[] = [];
  const highwayLoop: { x: number; z: number }[] = [];
  for (let i = 0; i < hwCount; i++) {
    const s = (i / hwCount) * path.totalLength;
    const p = samplePath(path, s);
    highwayLoop.push({ x: p.x, z: p.z });
    hwIds.push(pushNode(p.x, p.y + roadTopOffset, p.z));
  }
  for (let i = 0; i < hwCount; i++) {
    addEdge(nodes, hwIds[i]!, hwIds[(i + 1) % hwCount]!);
  }

  // Also sample a denser loop outline for clean minimap drawing
  const denseLoop: { x: number; z: number }[] = [];
  for (let i = 0; i < 120; i++) {
    const p = samplePath(path, (i / 120) * path.totalLength);
    denseLoop.push({ x: p.x, z: p.z });
  }

  // 2. City grid nodes at every (STREET_X_ARMS, STREET_Z_ARMS)
  const gridY = CITY_Y + roadTopOffset;
  const gridIds = new Map<string, number>();
  for (const sx of STREET_X_ARMS) {
    for (const sz of STREET_Z_ARMS) {
      if (sx === 0 && sz === 0) continue;
      gridIds.set(`${sx},${sz}`, pushNode(sx, gridY, sz));
    }
  }

  // Roundabout 4 entry/exit points + circular segments
  const rbR = ROUNDABOUT_OUTER_R - 5;
  const rbS = pushNode(0, gridY, -rbR);
  const rbN = pushNode(0, gridY, rbR);
  const rbW = pushNode(-rbR, gridY, 0);
  const rbE = pushNode(rbR, gridY, 0);
  addEdge(nodes, rbS, rbW);
  addEdge(nodes, rbW, rbN);
  addEdge(nodes, rbN, rbE);
  addEdge(nodes, rbE, rbS);

  // Connect N-S avenue (x = 0) and E-W avenue (z = 0) through roundabout and out to highway junctions
  const jWest = hwIds[0]!;
  const jNorth = hwIds[12]!;
  const jEast = hwIds[24]!;
  const jSouth = hwIds[36]!;

  addEdge(nodes, jWest, gridIds.get("-140,0")!);
  addEdge(nodes, gridIds.get("-140,0")!, rbW);
  addEdge(nodes, rbE, gridIds.get("140,0")!);
  addEdge(nodes, gridIds.get("140,0")!, jEast);

  addEdge(nodes, jSouth, gridIds.get("0,-160")!);
  addEdge(nodes, gridIds.get("0,-160")!, rbS);
  addEdge(nodes, rbN, gridIds.get("0,160")!);
  addEdge(nodes, gridIds.get("0,160")!, jNorth);

  // Connect secondary N-S and E-W streets
  for (const sx of [-140, 140]) {
    addEdge(nodes, gridIds.get(`${sx},-160`)!, gridIds.get(`${sx},0`)!);
    addEdge(nodes, gridIds.get(`${sx},0`)!, gridIds.get(`${sx},160`)!);
  }
  for (const sz of [-160, 160]) {
    addEdge(nodes, gridIds.get(`-140,${sz}`)!, gridIds.get(`0,${sz}`)!);
    addEdge(nodes, gridIds.get(`0,${sz}`)!, gridIds.get(`140,${sz}`)!);
  }

  // 3. Garage forecourt trigger node connected to nearest highway node (s ~ 44m -> index ~1)
  const gSpec = getGarageSpec(path);
  const gHwId = pushNode(gSpec.roadX, gSpec.baseY + roadTopOffset, gSpec.roadZ);
  addEdge(nodes, hwIds[0]!, gHwId);
  addEdge(nodes, gHwId, hwIds[1]!);
  const gTriggerId = pushNode(gSpec.triggerX, gSpec.baseY + roadTopOffset, gSpec.triggerZ);
  addEdge(nodes, gHwId, gTriggerId);

  const jWPos = nodes[jWest]!;
  const jEPos = nodes[jEast]!;
  const jNPos = nodes[jNorth]!;
  const jSPos = nodes[jSouth]!;
  const streets = [
    { x0: jWPos.x, z0: 0, x1: -ROUNDABOUT_OUTER_R + 2, z1: 0 },
    { x0: ROUNDABOUT_OUTER_R - 2, z0: 0, x1: jEPos.x, z1: 0 },
    { x0: 0, z0: jSPos.z, x1: 0, z1: -ROUNDABOUT_OUTER_R + 2 },
    { x0: 0, z0: ROUNDABOUT_OUTER_R - 2, x1: 0, z1: jNPos.z },
    { x0: -140, z0: -245, x1: -140, z1: 245 },
    { x0: 140, z0: -245, x1: 140, z1: 245 },
    { x0: -215, z0: -160, x1: 215, z1: -160 },
    { x0: -215, z0: 160, x1: 215, z1: 160 },
  ];

  return {
    nodes,
    highwayLoop: denseLoop,
    streets,
    garage: {
      x: gSpec.bayX,
      z: gSpec.bayZ,
      triggerX: gSpec.triggerX,
      triggerZ: gSpec.triggerZ,
    },
  };
}

function findNearestNode(nodes: RoadNode[], x: number, z: number): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    const d = (n.x - x) * (n.x - x) + (n.z - z) * (n.z - z);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** Computes a road-following route from `(startX, startZ)` to `(goalX, goalZ)`. */
export function computeGpsRoute(
  graph: RoadGraph,
  startX: number,
  startZ: number,
  goalX: number,
  goalZ: number,
): RoadPoint[] {
  const { nodes } = graph;
  const startId = findNearestNode(nodes, startX, startZ);
  const goalId = findNearestNode(nodes, goalX, goalZ);

  const dist = new Float64Array(nodes.length).fill(Infinity);
  const prev = new Int32Array(nodes.length).fill(-1);
  const visited = new Uint8Array(nodes.length);
  dist[startId] = 0;

  for (let step = 0; step < nodes.length; step++) {
    let u = -1;
    let best = Infinity;
    for (let i = 0; i < nodes.length; i++) {
      if (!visited[i] && dist[i]! < best) {
        best = dist[i]!;
        u = i;
      }
    }
    if (u === -1 || u === goalId) break;
    visited[u] = 1;
    for (const e of nodes[u]!.edges) {
      const nd = best + e.cost;
      if (nd < dist[e.to]!) {
        dist[e.to] = nd;
        prev[e.to] = u;
      }
    }
  }

  const chain: RoadPoint[] = [];
  let cur = goalId;
  while (cur !== -1) {
    const n = nodes[cur]!;
    chain.push({ x: n.x, y: n.y, z: n.z });
    cur = prev[cur]!;
  }
  chain.reverse();

  // Prepend start position if offset cleanly and append off-road destination pin if needed
  const first = chain[0];
  if (first && Math.hypot(first.x - startX, first.z - startZ) > 3) {
    chain.unshift({ x: startX, y: first.y, z: startZ });
  }
  const last = chain[chain.length - 1];
  if (last && Math.hypot(last.x - goalX, last.z - goalZ) > 5) {
    chain.push({ x: goalX, y: last.y, z: goalZ });
  }
  return chain;
}

/** Measures total polyline length in metres. */
export function measureRouteDistance(route: readonly RoadPoint[]): number {
  let total = 0;
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1]!;
    const b = route[i]!;
    total += Math.hypot(b.x - a.x, b.z - a.z);
  }
  return total;
}
