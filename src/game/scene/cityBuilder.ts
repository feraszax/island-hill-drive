import * as THREE from "three";
import {
  addBreakableProp,
  addSolidBox,
  addSolidCircle,
  addSolidSegment,
  type CollisionEvent,
  type WorldColliders,
} from "../sim/colliders";
import {
  CITY_Y,
  GARAGE_HIGHWAY_S,
  isInsideHighwayLoop,
  ROUNDABOUT_INNER_R,
  ROUNDABOUT_OUTER_R,
  samplePath,
  STREET_X_ARMS,
  STREET_Z_ARMS,
  type HighwayPath,
} from "../sim/highway";
import type { CityTextureSet } from "./cityTextures";

export interface RoadSurfaceSpec {
  minY: number;
  maxY: number;
  width: number;
}

export interface CityColliderPart {
  positions: ArrayLike<number>;
  indices: ArrayLike<number> | null;
}

export interface BuiltCity {
  group: THREE.Group;
  groundParts: CityColliderPart[];
  stepDynamics: (
    dt: number,
    events: CollisionEvent[],
    groundFn: (x: number, z: number) => number | null,
  ) => void;
  dispose: () => void;
}

const STREET_WIDTH = 14;
const BLOCK_CURB_HEIGHT = 0.05;
const LAMP_HEIGHT = 7.2;
const MAX_FLYING_POLES = 45;
const MAX_SPARKS = 180;

/** Deterministic pseudo-random number in [0, 1). */
function hash2(x: number, z: number, salt = 0): number {
  const n = Math.sin(x * 12.9898 + z * 78.233 + salt * 43.17) * 43758.5453;
  return n - Math.floor(n);
}

/** Creates an axis-aligned horizontal quad at elevation `y` with UVs stretched to tile length. */
function makeStreetQuad(
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  y: number,
  vertical: boolean,
): THREE.BufferGeometry {
  const len = vertical ? Math.abs(z1 - z0) : Math.abs(x1 - x0);
  const vMax = Math.max(1, len / 22);
  const positions = new Float32Array([x0, y, z0, x0, y, z1, x1, y, z0, x1, y, z1]);
  const normals = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]);
  const uvs = vertical
    ? new Float32Array([0, 0, 0, vMax, 1, 0, 1, vMax])
    : new Float32Array([0, 0, 1, 0, 0, vMax, 1, vMax]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setIndex([0, 1, 2, 1, 3, 2]);
  geo.computeBoundingSphere();
  return geo;
}

function makeFlatRect(
  cx: number,
  cz: number,
  w: number,
  d: number,
  y: number,
  uRepeat = 1,
  vRepeat = 1,
): THREE.BufferGeometry {
  const hw = w * 0.5;
  const hd = d * 0.5;
  const positions = new Float32Array([
    cx - hw,
    y,
    cz - hd,
    cx - hw,
    y,
    cz + hd,
    cx + hw,
    y,
    cz - hd,
    cx + hw,
    y,
    cz + hd,
  ]);
  const normals = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]);
  const uvs = new Float32Array([0, 0, 0, vRepeat, uRepeat, 0, uRepeat, vRepeat]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setIndex([0, 1, 2, 1, 3, 2]);
  geo.computeBoundingSphere();
  return geo;
}

function pushColliderQuad(
  positions: number[],
  indices: number[],
  minX: number,
  minZ: number,
  maxX: number,
  maxZ: number,
  y: number,
) {
  const base = positions.length / 3;
  positions.push(minX, y, minZ, minX, y, maxZ, maxX, y, minZ, maxX, y, maxZ);
  indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
}

/** Builds a continuous grassy basin mesh filling the entire interior of the highway loop. */
function buildBasinGroundGeometry(path: HighwayPath, basinY: number): THREE.BufferGeometry {
  const step = 10;
  const minX = -310;
  const maxX = 310;
  const minZ = -400;
  const maxZ = 400;
  const cols = Math.round((maxX - minX) / step) + 1;
  const rows = Math.round((maxZ - minZ) / step) + 1;

  const insideMask = new Uint8Array(cols * rows);
  for (let ix = 0; ix < cols; ix++) {
    const x = minX + ix * step;
    for (let iz = 0; iz < rows; iz++) {
      const z = minZ + iz * step;
      insideMask[ix * rows + iz] = isInsideHighwayLoop(path, x, z, -14) ? 1 : 0;
    }
  }

  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const cA = new THREE.Color("#5c8236");
  const cB = new THREE.Color("#51752e");
  const tmpColor = new THREE.Color();

  const vertMap = new Int32Array(cols * rows).fill(-1);
  const ensureVert = (ix: number, iz: number): number => {
    const k = ix * rows + iz;
    if (vertMap[k]! !== -1) return vertMap[k]!;
    const x = minX + ix * step;
    const z = minZ + iz * step;
    const vIdx = positions.length / 3;
    vertMap[k] = vIdx;
    positions.push(x, basinY, z);
    tmpColor.copy(cA).lerp(cB, hash2(x * 0.05, z * 0.05));
    colors.push(tmpColor.r, tmpColor.g, tmpColor.b);
    return vIdx;
  };

  for (let ix = 0; ix < cols - 1; ix++) {
    for (let iz = 0; iz < rows - 1; iz++) {
      const m00 = insideMask[ix * rows + iz]!;
      const m01 = insideMask[ix * rows + iz + 1]!;
      const m10 = insideMask[(ix + 1) * rows + iz]!;
      const m11 = insideMask[(ix + 1) * rows + iz + 1]!;
      if (m00 + m01 + m10 + m11 === 0) continue;

      const a = ensureVert(ix, iz);
      const b = ensureVert(ix, iz + 1);
      const c = ensureVert(ix + 1, iz);
      const d = ensureVert(ix + 1, iz + 1);
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** Builds a continuous 360-degree low-poly mountain range surrounding the horizon. */
function buildHorizonMountainsGeometry(): THREE.BufferGeometry {
  const angularSegs = 144;
  const radialRings = 6;
  const radii = [840, 1020, 1210, 1400, 1600, 1850];
  const ringElevBase = [-3, 35, 115, 165, 95, -4];

  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const green = new THREE.Color("#426130");
  const rock = new THREE.Color("#636e7a");
  const snow = new THREE.Color("#e2eaf2");
  const tmp = new THREE.Color();

  for (let r = 0; r < radialRings; r++) {
    const baseR = radii[r]!;
    const baseH = ringElevBase[r]!;
    for (let a = 0; a <= angularSegs; a++) {
      const theta = ((a % angularSegs) / angularSegs) * Math.PI * 2;
      const ridge1 = Math.sin(theta * 5 + 0.4) * 34;
      const ridge2 = Math.cos(theta * 11 - 1.1) * 26;
      const ridge3 = Math.sin(theta * 23 + r * 1.9) * 18;
      const jagged = (hash2(a % angularSegs, r, 7) - 0.5) * 28;

      const isEdgeRing = r === 0 || r === radialRings - 1;
      const y = isEdgeRing ? baseH : Math.max(8, baseH + ridge1 + ridge2 + ridge3 + jagged);
      const rad = baseR + (isEdgeRing ? 0 : (hash2(r, a % angularSegs, 3) - 0.5) * 55);

      positions.push(Math.cos(theta) * rad, y, Math.sin(theta) * rad);

      if (y < 45) {
        tmp.copy(green).lerp(rock, Math.max(0, y / 45) * 0.45);
      } else if (y < 140) {
        tmp.copy(rock).lerp(snow, Math.max(0, (y - 95) / 85));
      } else {
        tmp.copy(rock).lerp(snow, Math.min(1, (y - 90) / 80));
      }
      colors.push(tmp.r, tmp.g, tmp.b);
    }
  }

  const stride = angularSegs + 1;
  for (let r = 0; r < radialRings - 1; r++) {
    for (let a = 0; a < angularSegs; a++) {
      const i0 = r * stride + a;
      const i1 = i0 + 1;
      const i2 = (r + 1) * stride + a;
      const i3 = i2 + 1;
      indices.push(i0, i1, i2, i1, i3, i2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

interface BuildingSpec {
  cx: number;
  cz: number;
  w: number;
  h: number;
  d: number;
  kind: "skyscraper" | "apartment" | "shop";
  tint: string;
}

interface PropPlacement {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

type BreakableVisual =
  | {
      kind: "lamp";
      instIndex: number;
      x: number;
      y: number;
      z: number;
      yaw: number;
      poleInst: THREE.InstancedMesh;
      armInst: THREE.InstancedMesh;
      headInst: THREE.InstancedMesh;
      poleGeo: THREE.BufferGeometry;
      armGeo: THREE.BufferGeometry;
      headGeo: THREE.BufferGeometry;
      poleMat: THREE.Material;
      brokenBulbMat: THREE.Material;
      detached: boolean;
    }
  | {
      kind: "sign";
      instIndex: number;
      x: number;
      y: number;
      z: number;
      yaw: number;
      w: number;
      h: number;
      postHeight: number;
      postInst: THREE.InstancedMesh;
      boardInst: THREE.InstancedMesh;
      postGeo: THREE.BufferGeometry;
      boardGeo: THREE.BufferGeometry;
      postMat: THREE.Material;
      boardMat: THREE.Material;
      detached: boolean;
    }
  | {
      kind: "bollard";
      instIndex: number;
      x: number;
      y: number;
      z: number;
      yaw: number;
      postInst: THREE.InstancedMesh;
      collarInst: THREE.InstancedMesh;
      postGeo: THREE.BufferGeometry;
      collarGeo: THREE.BufferGeometry;
      postMat: THREE.Material;
      collarMat: THREE.Material;
      detached: boolean;
    };

interface FlyingPole {
  mesh: THREE.Group;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  halfLen: number;
  spinAxis: THREE.Vector3;
  spinRate: number;
  bounces: number;
  settled: boolean;
}

interface SparkParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
}

const _zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
const _dq = new THREE.Quaternion();
const _upWorld = new THREE.Vector3();
const _sparkDummy = new THREE.Object3D();
const _sparkDir = new THREE.Vector3();
const _zAxis = new THREE.Vector3(0, 0, 1);

export function buildCity(
  path: HighwayPath,
  road: RoadSurfaceSpec,
  textures: CityTextureSet,
  colliders: WorldColliders,
): BuiltCity {
  const group = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const instancedMeshes: THREE.InstancedMesh[] = [];
  const groundParts: CityColliderPart[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const roadTopY = CITY_Y + road.maxY;
  const basinY = CITY_Y - 0.04;
  const halfStreet = STREET_WIDTH * 0.5;

  const jWest = samplePath(path, 0);
  const jNorth = samplePath(path, path.totalLength * 0.25);
  const jEast = samplePath(path, path.totalLength * 0.5);
  const jSouth = samplePath(path, path.totalLength * 0.75);

  // 1. Solid green city basin terrain covering interior of highway loop
  const basinGeo = trackGeo(buildBasinGroundGeometry(path, basinY));
  const basinMat = trackMat(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.96,
      metalness: 0,
    }),
  );
  const basinMesh = new THREE.Mesh(basinGeo, basinMat);
  basinMesh.receiveShadow = true;
  group.add(basinMesh);
  groundParts.push({
    positions: basinGeo.getAttribute("position").array as ArrayLike<number>,
    indices: basinGeo.getIndex() ? (basinGeo.getIndex()!.array as ArrayLike<number>) : null,
  });

  // 2. Materials for city streets, intersections, roundabout, crosswalks, and parking lots
  const makeRoadMat = (map: THREE.Texture, offsetFactor = -1) =>
    trackMat(
      new THREE.MeshStandardMaterial({
        map,
        roughnessMap: textures.asphaltRoughness,
        bumpMap: textures.asphaltBump,
        bumpScale: 0.035,
        roughness: 0.78,
        metalness: 0.06,
        envMapIntensity: 1.05,
        polygonOffset: true,
        polygonOffsetFactor: offsetFactor,
        polygonOffsetUnits: offsetFactor,
      }),
    );

  const streetMat = makeRoadMat(textures.asphaltStreet, -1);
  const interMat = makeRoadMat(textures.intersection, -2);
  const roundaboutMat = makeRoadMat(textures.roundaboutRing, -2);
  const crosswalkMat = makeRoadMat(textures.crosswalk, -3);
  const parkingMat = makeRoadMat(textures.parkingLot, -1);

  const addRoadSurface = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
    trackGeo(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    group.add(mesh);
    groundParts.push({
      positions: geo.getAttribute("position").array as ArrayLike<number>,
      indices: geo.getIndex() ? (geo.getIndex()!.array as ArrayLike<number>) : null,
    });
  };

  // Cardinal North-South Avenue (x = 0), connecting cleanly into the 20m wide highway
  const southConnectZ = jSouth.z + 9.4;
  const northConnectZ = jNorth.z - 9.4;
  addRoadSurface(
    makeStreetQuad(
      -halfStreet,
      southConnectZ,
      halfStreet,
      -ROUNDABOUT_OUTER_R + 1.5,
      roadTopY + 0.004,
      true,
    ),
    streetMat,
  );
  addRoadSurface(
    makeStreetQuad(
      -halfStreet,
      ROUNDABOUT_OUTER_R - 1.5,
      halfStreet,
      northConnectZ,
      roadTopY + 0.004,
      true,
    ),
    streetMat,
  );

  // Cardinal East-West Avenue (z = 0)
  const westConnectX = jWest.x + 9.4;
  const eastConnectX = jEast.x - 9.4;
  addRoadSurface(
    makeStreetQuad(
      westConnectX,
      -halfStreet,
      -ROUNDABOUT_OUTER_R + 1.5,
      halfStreet,
      roadTopY + 0.004,
      false,
    ),
    streetMat,
  );
  addRoadSurface(
    makeStreetQuad(
      ROUNDABOUT_OUTER_R - 1.5,
      -halfStreet,
      eastConnectX,
      halfStreet,
      roadTopY + 0.004,
      false,
    ),
    streetMat,
  );

  // Secondary city grid streets (x = +/-140, z = +/-160)
  for (const sx of [-140, 140]) {
    addRoadSurface(
      makeStreetQuad(sx - halfStreet, -245, sx + halfStreet, 245, roadTopY + 0.003, true),
      streetMat,
    );
  }
  for (const sz of [-160, 160]) {
    addRoadSurface(
      makeStreetQuad(-215, sz - halfStreet, 215, sz + halfStreet, roadTopY + 0.003, false),
      streetMat,
    );
  }

  // 8 four-way intersections
  for (const sx of STREET_X_ARMS) {
    for (const sz of STREET_Z_ARMS) {
      if (sx === 0 && sz === 0) continue;
      addRoadSurface(makeFlatRect(sx, sz, 18, 18, roadTopY + 0.012), interMat);
    }
  }

  // Crosswalks right inside the 4 highway junction exits
  const junctionCrosswalks: [number, number, boolean][] = [
    [jWest.x + 15.5, 0, true],
    [jEast.x - 15.5, 0, true],
    [0, jNorth.z - 15.5, false],
    [0, jSouth.z + 15.5, false],
  ];
  for (const [cx, cz, rotated] of junctionCrosswalks) {
    const geo = trackGeo(makeFlatRect(0, 0, STREET_WIDTH, 5.2, roadTopY + 0.014));
    if (rotated) geo.rotateY(Math.PI / 2);
    geo.translate(cx, 0, cz);
    const mesh = new THREE.Mesh(geo, crosswalkMat);
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // 3. Central Roundabout at (0, 0) with Grassy Center Island, Curb, Crosswalks, Monument, and Park Trees
  const rbGeo = trackGeo(new THREE.RingGeometry(ROUNDABOUT_INNER_R, ROUNDABOUT_OUTER_R, 64));
  rbGeo.rotateX(-Math.PI / 2);
  rbGeo.translate(0, roadTopY + 0.012, 0);
  const rbMesh = new THREE.Mesh(rbGeo, roundaboutMat);
  rbMesh.receiveShadow = true;
  group.add(rbMesh);
  groundParts.push({
    positions: rbGeo.getAttribute("position").array as ArrayLike<number>,
    indices: rbGeo.getIndex() ? (rbGeo.getIndex()!.array as ArrayLike<number>) : null,
  });

  // Four roundabout crosswalks
  for (const [cx, cz, rot] of [
    [0, ROUNDABOUT_OUTER_R + 3, 0],
    [0, -(ROUNDABOUT_OUTER_R + 3), 0],
    [ROUNDABOUT_OUTER_R + 3, 0, Math.PI / 2],
    [-(ROUNDABOUT_OUTER_R + 3), 0, Math.PI / 2],
  ] as [number, number, number][]) {
    const cwGeo = trackGeo(makeFlatRect(0, 0, STREET_WIDTH + 2, 5.2, roadTopY + 0.015));
    if (rot !== 0) cwGeo.rotateY(rot);
    cwGeo.translate(cx, 0, cz);
    const mesh = new THREE.Mesh(cwGeo, crosswalkMat);
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // Grassy center island & stone curb
  const curbGeo = trackGeo(
    new THREE.CylinderGeometry(ROUNDABOUT_INNER_R + 0.3, ROUNDABOUT_INNER_R + 0.5, 0.22, 48),
  );
  curbGeo.translate(0, roadTopY + 0.11, 0);
  const concreteMat = trackMat(
    new THREE.MeshStandardMaterial({ color: "#b6bcc2", roughness: 0.9 }),
  );
  const curbMesh = new THREE.Mesh(curbGeo, concreteMat);
  curbMesh.receiveShadow = true;
  group.add(curbMesh);

  const grassIslandGeo = trackGeo(
    new THREE.CylinderGeometry(ROUNDABOUT_INNER_R - 0.6, ROUNDABOUT_INNER_R - 0.6, 0.26, 48),
  );
  grassIslandGeo.translate(0, roadTopY + 0.13, 0);
  const lushGrassMat = trackMat(
    new THREE.MeshStandardMaterial({ color: "#4e8732", roughness: 0.94 }),
  );
  const grassIslandMesh = new THREE.Mesh(grassIslandGeo, lushGrassMat);
  grassIslandMesh.receiveShadow = true;
  group.add(grassIslandMesh);
  groundParts.push({
    positions: grassIslandGeo.getAttribute("position").array as ArrayLike<number>,
    indices: grassIslandGeo.getIndex()
      ? (grassIslandGeo.getIndex()!.array as ArrayLike<number>)
      : null,
  });

  // Central Plaza Fountain Pedestal + Obelisk Landmark (solid circular collider)
  const plinthGeo = trackGeo(new THREE.CylinderGeometry(3.6, 4.2, 1.1, 16));
  plinthGeo.translate(0, roadTopY + 0.7, 0);
  group.add(new THREE.Mesh(plinthGeo, concreteMat));

  const obeliskGeo = trackGeo(new THREE.CylinderGeometry(0.45, 1.35, 8.5, 4));
  obeliskGeo.rotateY(Math.PI / 4);
  obeliskGeo.translate(0, roadTopY + 5.2, 0);
  const monumentMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#d4a656",
      metalness: 0.45,
      roughness: 0.35,
    }),
  );
  group.add(new THREE.Mesh(obeliskGeo, monumentMat));
  addSolidCircle(colliders, { x: 0, z: 0, r: 4.2 });

  // 4. Parking Lots (4 paved lots connected to the city grid) + Parked Cars (solid boxes)
  const parkingLots: {
    cx: number;
    cz: number;
    w: number;
    d: number;
    driveAxis: "x" | "z";
    dir: 1 | -1;
  }[] = [
    { cx: -68, cz: 108, w: 48, d: 38, driveAxis: "z", dir: 1 },
    { cx: 68, cz: -108, w: 48, d: 38, driveAxis: "z", dir: -1 },
    { cx: -68, cz: -108, w: 48, d: 38, driveAxis: "z", dir: -1 },
    { cx: 68, cz: 108, w: 48, d: 38, driveAxis: "z", dir: 1 },
  ];

  const parkedCarSpecs: { x: number; z: number; yaw: number; color: string }[] = [];
  const carPalette = ["#dc2626", "#2563eb", "#eab308", "#e2e8f0", "#16a34a", "#f97316", "#64748b"];

  for (const lot of parkingLots) {
    addRoadSurface(makeFlatRect(lot.cx, lot.cz, lot.w, lot.d, roadTopY + 0.008), parkingMat);
    const apronCenterZ = lot.cz + lot.dir * (lot.d * 0.5 + 15);
    addRoadSurface(
      makeFlatRect(lot.cx, apronCenterZ, 14, 34, roadTopY + 0.005),
      makeRoadMat(textures.asphaltStreet, -1),
    );
    for (const side of [-1, 1]) {
      const curb = trackGeo(new THREE.BoxGeometry(1.2, 0.28, lot.d));
      curb.translate(lot.cx + side * (lot.w * 0.5 + 0.6), roadTopY + 0.14, lot.cz);
      group.add(new THREE.Mesh(curb, concreteMat));
    }
    const stallOffsets = [-16, -9, -2, 5, 12, 19];
    stallOffsets.forEach((ox, idx) => {
      if (hash2(lot.cx + ox, lot.cz, idx) < 0.28) return;
      const rowZ = idx % 2 === 0 ? lot.cz - lot.d * 0.34 : lot.cz + lot.d * 0.34;
      const yaw = idx % 2 === 0 ? 0 : Math.PI;
      const px = lot.cx + ox;
      parkedCarSpecs.push({
        x: px,
        z: rowZ,
        yaw,
        color: carPalette[(Math.abs(lot.cx + idx * 3) | 0) % carPalette.length]!,
      });
      addSolidBox(colliders, {
        minX: px - 0.98,
        minZ: rowZ - 2.05,
        maxX: px + 0.98,
        maxZ: rowZ + 2.05,
      });
    });
  }

  if (parkedCarSpecs.length > 0) {
    const bodyGeo = trackGeo(new THREE.BoxGeometry(1.9, 0.68, 4.1));
    const bodyMat = trackMat(new THREE.MeshStandardMaterial({ roughness: 0.32, metalness: 0.55 }));
    const cabinGeo = trackGeo(new THREE.BoxGeometry(1.6, 0.52, 2.0));
    const cabinMat = trackMat(
      new THREE.MeshStandardMaterial({ color: "#1e293b", roughness: 0.25, metalness: 0.3 }),
    );

    const bodyInst = new THREE.InstancedMesh(bodyGeo, bodyMat, parkedCarSpecs.length);
    const cabinInst = new THREE.InstancedMesh(cabinGeo, cabinMat, parkedCarSpecs.length);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    parkedCarSpecs.forEach((c, i) => {
      dummy.position.set(c.x, roadTopY + 0.44, c.z);
      dummy.rotation.set(0, c.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bodyInst.setMatrixAt(i, dummy.matrix);
      bodyInst.setColorAt(i, color.set(c.color));

      dummy.position.set(c.x, roadTopY + 0.96, c.z - Math.cos(c.yaw) * 0.2);
      dummy.updateMatrix();
      cabinInst.setMatrixAt(i, dummy.matrix);
    });
    bodyInst.instanceMatrix.needsUpdate = true;
    if (bodyInst.instanceColor) bodyInst.instanceColor.needsUpdate = true;
    cabinInst.instanceMatrix.needsUpdate = true;
    bodyInst.computeBoundingSphere();
    cabinInst.computeBoundingSphere();
    instancedMeshes.push(bodyInst, cabinInst);
    group.add(bodyInst, cabinInst);
  }

  // 5. City Blocks, Plazas, Varied Low-Poly Buildings (solid boxes) & Urban Park Trees (solid trunks)
  const sidewalkPositions: number[] = [];
  const sidewalkIndices: number[] = [];
  const buildings: BuildingSpec[] = [];
  const cityTrees: { x: number; z: number; scale: number }[] = [];

  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    cityTrees.push({ x: Math.cos(a) * 8.2, z: Math.sin(a) * 8.2, scale: 0.95 });
  }

  const overlapsStreetOrLot = (cx: number, cz: number, hw: number, hd: number): boolean => {
    const streetMargin = halfStreet + 4.5;
    for (const sx of STREET_X_ARMS) {
      if (Math.abs(cx - sx) < hw + streetMargin) return true;
    }
    for (const sz of STREET_Z_ARMS) {
      if (Math.abs(cz - sz) < hd + streetMargin) return true;
    }
    if (Math.hypot(cx, cz) < ROUNDABOUT_OUTER_R + Math.max(hw, hd) + 6) return true;
    for (const lot of parkingLots) {
      if (
        Math.abs(cx - lot.cx) < hw + lot.w * 0.5 + 8 &&
        Math.abs(cz - lot.cz) < hd + lot.d * 0.5 + 22
      ) {
        return true;
      }
    }
    for (const [px, pz] of [
      [cx, cz],
      [cx - hw, cz - hd],
      [cx + hw, cz - hd],
      [cx - hw, cz + hd],
      [cx + hw, cz + hd],
    ] as [number, number][]) {
      if (!isInsideHighwayLoop(path, px, pz, 24)) return true;
    }
    return false;
  };

  for (let gx = -245; gx <= 245; gx += 46) {
    for (let gz = -335; gz <= 335; gz += 46) {
      const blockW = 34;
      const blockD = 34;
      if (overlapsStreetOrLot(gx, gz, blockW * 0.5, blockD * 0.5)) continue;

      const bx0 = gx - blockW * 0.5;
      const bx1 = gx + blockW * 0.5;
      const bz0 = gz - blockD * 0.5;
      const bz1 = gz + blockD * 0.5;
      const padGeo = trackGeo(new THREE.BoxGeometry(blockW, BLOCK_CURB_HEIGHT * 2, blockD));
      padGeo.translate(gx, roadTopY, gz);
      const padMesh = new THREE.Mesh(padGeo, concreteMat);
      padMesh.receiveShadow = true;
      group.add(padMesh);
      pushColliderQuad(
        sidewalkPositions,
        sidewalkIndices,
        bx0,
        bz0,
        bx1,
        bz1,
        roadTopY + BLOCK_CURB_HEIGHT,
      );

      const r = hash2(gx, gz, 11);
      const distFromCenter = Math.hypot(gx, gz);

      if (r < 0.16) {
        const lawnGeo = trackGeo(new THREE.BoxGeometry(blockW - 4, 0.08, blockD - 4));
        lawnGeo.translate(gx, roadTopY + BLOCK_CURB_HEIGHT + 0.02, gz);
        group.add(new THREE.Mesh(lawnGeo, lushGrassMat));
        for (const [ox, oz] of [
          [-9, -9],
          [9, -9],
          [-9, 9],
          [9, 9],
        ] as [number, number][]) {
          cityTrees.push({ x: gx + ox, z: gz + oz, scale: 0.9 + hash2(gx + ox, gz + oz) * 0.4 });
        }
        continue;
      }

      if (distFromCenter < 185 && r < 0.58) {
        const w = 18 + hash2(gx, gz, 1) * 9;
        const d = 18 + hash2(gx, gz, 2) * 9;
        const h = 36 + hash2(gx, gz, 3) * 46;
        const skyTints = ["#7dd3fc", "#93c5fd", "#cbd5e1", "#bae6fd"];
        buildings.push({
          cx: gx,
          cz: gz,
          w,
          h,
          d,
          kind: "skyscraper",
          tint: skyTints[Math.floor(hash2(gx, gz, 4) * skyTints.length)]!,
        });
        addSolidBox(colliders, {
          minX: gx - w * 0.5,
          minZ: gz - d * 0.5,
          maxX: gx + w * 0.5,
          maxZ: gz + d * 0.5,
        });
      } else if (r < 0.82) {
        const w = 20 + hash2(gx, gz, 5) * 6;
        const d = 15 + hash2(gx, gz, 6) * 8;
        const h = 15 + hash2(gx, gz, 7) * 14;
        const aptTints = ["#f3e8dc", "#e7d4c0", "#d8c7b8", "#f1f5f9"];
        buildings.push({
          cx: gx,
          cz: gz,
          w,
          h,
          d,
          kind: "apartment",
          tint: aptTints[Math.floor(hash2(gx, gz, 8) * aptTints.length)]!,
        });
        addSolidBox(colliders, {
          minX: gx - w * 0.5,
          minZ: gz - d * 0.5,
          maxX: gx + w * 0.5,
          maxZ: gz + d * 0.5,
        });
        cityTrees.push({ x: gx - 12, z: gz + 12, scale: 0.85 });
      } else {
        for (const side of [-8.5, 8.5]) {
          const w = 13;
          const d = 16;
          const h = 7 + hash2(gx + side, gz, 9) * 4;
          const shopTints = ["#fff7ed", "#fef3c7", "#ecfeff", "#fce7f3"];
          buildings.push({
            cx: gx + side,
            cz: gz,
            w,
            h,
            d,
            kind: "shop",
            tint: shopTints[Math.floor(hash2(gx + side, gz, 10) * shopTints.length)]!,
          });
          addSolidBox(colliders, {
            minX: gx + side - w * 0.5,
            minZ: gz - d * 0.5,
            maxX: gx + side + w * 0.5,
            maxZ: gz + d * 0.5,
          });
        }
      }
    }
  }

  groundParts.push({ positions: sidewalkPositions, indices: sidewalkIndices });

  const skyList = buildings.filter((b) => b.kind === "skyscraper");
  const aptList = buildings.filter((b) => b.kind === "apartment");
  const shopList = buildings.filter((b) => b.kind === "shop");

  const addBuildingGroup = (
    list: BuildingSpec[],
    tex: THREE.Texture,
    roughness: number,
    metalness: number,
    emissiveIntensity: number,
    withRoofTier: boolean,
  ) => {
    if (list.length === 0) return;
    const boxGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
    const mat = trackMat(
      new THREE.MeshStandardMaterial({
        map: tex,
        emissiveMap: tex,
        emissive: new THREE.Color("#ffdca8"),
        emissiveIntensity,
        roughness,
        metalness,
      }),
    );
    const inst = new THREE.InstancedMesh(boxGeo, mat, list.length);
    const dummy = new THREE.Object3D();
    const c = new THREE.Color();

    list.forEach((b, i) => {
      dummy.position.set(b.cx, roadTopY + BLOCK_CURB_HEIGHT + b.h * 0.5, b.cz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(b.w, b.h, b.d);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
      inst.setColorAt(i, c.set(b.tint));
    });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.computeBoundingSphere();
    instancedMeshes.push(inst);
    group.add(inst);

    if (withRoofTier) {
      const capGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
      const capMat = trackMat(
        new THREE.MeshStandardMaterial({ color: "#334155", roughness: 0.6, metalness: 0.3 }),
      );
      const capInst = new THREE.InstancedMesh(capGeo, capMat, list.length);
      list.forEach((b, i) => {
        const tierH = Math.max(1.5, b.h * 0.1);
        dummy.position.set(b.cx, roadTopY + BLOCK_CURB_HEIGHT + b.h + tierH * 0.5, b.cz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(b.w * 0.68, tierH, b.d * 0.68);
        dummy.updateMatrix();
        capInst.setMatrixAt(i, dummy.matrix);
      });
      capInst.instanceMatrix.needsUpdate = true;
      capInst.computeBoundingSphere();
      instancedMeshes.push(capInst);
      group.add(capInst);
    }
  };

  addBuildingGroup(skyList, textures.skyscraperGlass, 0.25, 0.55, 0.28, true);
  addBuildingGroup(aptList, textures.apartmentBrick, 0.85, 0.05, 0.22, true);
  addBuildingGroup(shopList, textures.shopFront, 0.78, 0.05, 0.35, false);

  // City park & roundabout trees (grounded brown trunk + foliage + solid trunk collider)
  if (cityTrees.length > 0) {
    const trunkGeo = trackGeo(new THREE.CylinderGeometry(0.24, 0.42, 3.2, 8));
    const trunkMat = trackMat(
      new THREE.MeshStandardMaterial({ color: "#6b4423", roughness: 0.95 }),
    );
    const crownGeo = trackGeo(new THREE.ConeGeometry(2.2, 4.8, 7));
    const crownMat = trackMat(new THREE.MeshStandardMaterial({ color: "#3d7a31", roughness: 0.9 }));

    const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, cityTrees.length);
    const crownInst = new THREE.InstancedMesh(crownGeo, crownMat, cityTrees.length);
    const dummy = new THREE.Object3D();

    cityTrees.forEach((t, i) => {
      dummy.position.set(t.x, roadTopY + 1.55 * t.scale, t.z);
      dummy.rotation.set(0, hash2(t.x, t.z) * Math.PI, 0);
      dummy.scale.set(t.scale, t.scale, t.scale);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(t.x, roadTopY + 4.3 * t.scale, t.z);
      dummy.updateMatrix();
      crownInst.setMatrixAt(i, dummy.matrix);

      addSolidCircle(colliders, { x: t.x, z: t.z, r: 0.42 * t.scale });
    });
    trunkInst.instanceMatrix.needsUpdate = true;
    crownInst.instanceMatrix.needsUpdate = true;
    trunkInst.computeBoundingSphere();
    crownInst.computeBoundingSphere();
    instancedMeshes.push(trunkInst, crownInst);
    group.add(trunkInst, crownInst);
  }

  // 6. Breakable Street Props (Streetlamps & Road Signs), Solid Guardrails, Sparks, and Mountains
  const breakableVisuals = new Map<number, BreakableVisual>();
  const lamps: PropPlacement[] = [];

  const nearCross = (val: number, arms: readonly number[]) =>
    arms.some((a) => Math.abs(val - a) < 15);
  for (const sx of STREET_X_ARMS) {
    const zMin = sx === 0 ? -345 : -230;
    const zMax = sx === 0 ? 345 : 230;
    for (let z = zMin; z <= zMax; z += 44) {
      if (nearCross(z, STREET_Z_ARMS) || (sx === 0 && Math.abs(z) < 34)) continue;
      const side = (Math.round(z / 44) & 1) === 0 ? 1 : -1;
      lamps.push({
        x: sx + side * (halfStreet + 1.2),
        y: roadTopY,
        z,
        yaw: side > 0 ? Math.PI / 2 : -Math.PI / 2,
      });
    }
  }
  for (const sz of STREET_Z_ARMS) {
    const xMin = sz === 0 ? -255 : -200;
    const xMax = sz === 0 ? 255 : 200;
    for (let x = xMin; x <= xMax; x += 44) {
      if (nearCross(x, STREET_X_ARMS) || (sz === 0 && Math.abs(x) < 34)) continue;
      const side = (Math.round(x / 44) & 1) === 0 ? 1 : -1;
      lamps.push({
        x,
        y: roadTopY,
        z: sz + side * (halfStreet + 1.2),
        yaw: side > 0 ? 0 : Math.PI,
      });
    }
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const rx = Math.cos(a) * (ROUNDABOUT_OUTER_R + 1.6);
    const rz = Math.sin(a) * (ROUNDABOUT_OUTER_R + 1.6);
    lamps.push({ x: rx, y: roadTopY, z: rz, yaw: Math.atan2(-rx, -rz) + Math.PI });
  }
  const nearJunction = (s: number) => {
    const q = path.totalLength * 0.25;
    const rem = ((s % q) + q) % q;
    return rem < 22 || q - rem < 22;
  };
  const nearGarageOpening = (s: number) => {
    const d = Math.abs(s - GARAGE_HIGHWAY_S);
    return d < 20 || path.totalLength - d < 20;
  };
  for (let s = 30; s < path.totalLength; s += 55) {
    if (nearJunction(s) || nearGarageOpening(s)) continue;
    const p = samplePath(path, s);
    const d = 11.8;
    lamps.push({
      x: p.x + p.rx * d,
      y: p.y + road.maxY,
      z: p.z + p.rz * d,
      yaw: Math.atan2(p.rx, p.rz),
    });
  }

  if (lamps.length > 0) {
    const poleGeo = trackGeo(new THREE.CylinderGeometry(0.11, 0.16, LAMP_HEIGHT, 6));
    poleGeo.translate(0, LAMP_HEIGHT * 0.5, 0);
    const armGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.14, 2.2));
    armGeo.translate(0, LAMP_HEIGHT - 0.15, -0.95);
    const headGeo = trackGeo(new THREE.BoxGeometry(0.45, 0.16, 0.85));
    headGeo.translate(0, LAMP_HEIGHT - 0.26, -1.85);

    const poleMat = trackMat(
      new THREE.MeshStandardMaterial({ color: "#334155", metalness: 0.6, roughness: 0.45 }),
    );
    const bulbMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: "#fff7ed",
        emissive: new THREE.Color("#ffd88a"),
        emissiveIntensity: 1.6,
        roughness: 0.2,
      }),
    );
    const brokenBulbMat = trackMat(
      new THREE.MeshStandardMaterial({ color: "#475569", roughness: 0.7, metalness: 0.2 }),
    );

    const poleInst = new THREE.InstancedMesh(poleGeo, poleMat, lamps.length);
    const armInst = new THREE.InstancedMesh(armGeo, poleMat, lamps.length);
    const headInst = new THREE.InstancedMesh(headGeo, bulbMat, lamps.length);
    const dummy = new THREE.Object3D();

    lamps.forEach((l, i) => {
      dummy.position.set(l.x, l.y, l.z);
      dummy.rotation.set(0, l.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poleInst.setMatrixAt(i, dummy.matrix);
      armInst.setMatrixAt(i, dummy.matrix);
      headInst.setMatrixAt(i, dummy.matrix);

      const propId = addBreakableProp(colliders, {
        kind: "lamp",
        x: l.x,
        y: l.y,
        z: l.z,
        yaw: l.yaw,
        radius: 0.4,
        height: LAMP_HEIGHT,
      });
      breakableVisuals.set(propId, {
        kind: "lamp",
        instIndex: i,
        x: l.x,
        y: l.y,
        z: l.z,
        yaw: l.yaw,
        poleInst,
        armInst,
        headInst,
        poleGeo,
        armGeo,
        headGeo,
        poleMat,
        brokenBulbMat,
        detached: false,
      });
    });
    poleInst.instanceMatrix.needsUpdate = true;
    armInst.instanceMatrix.needsUpdate = true;
    headInst.instanceMatrix.needsUpdate = true;
    poleInst.computeBoundingSphere();
    armInst.computeBoundingSphere();
    headInst.computeBoundingSphere();
    instancedMeshes.push(poleInst, armInst, headInst);
    group.add(poleInst, armInst, headInst);
  }

  // Guardrails along the 4 sharp highway curves (solid segments outside the 20m wide highway)
  const railPlacements: { x: number; y: number; z: number; yaw: number; pitch: number }[] = [];
  for (let s = 0; s < path.totalLength; s += 3.2) {
    if (nearJunction(s) || nearGarageOpening(s)) continue;
    const p = samplePath(path, s);
    if (Math.abs(p.curvature) < 0.0052) continue;

    const d = 11.6;
    const gx = p.x + p.rx * d;
    const gy = p.y + road.maxY;
    const gz = p.z + p.rz * d;
    railPlacements.push({
      x: gx,
      y: gy,
      z: gz,
      yaw: p.heading,
      pitch: Math.atan(p.slope),
    });

    const segHalf = 1.65;
    addSolidSegment(colliders, {
      ax: gx - p.tx * segHalf,
      az: gz - p.tz * segHalf,
      bx: gx + p.tx * segHalf,
      bz: gz + p.tz * segHalf,
      r: 0.35,
      minY: gy - 1.5,
      maxY: gy + 3.0,
    });
  }

  if (railPlacements.length > 0) {
    const beamGeo = trackGeo(new THREE.BoxGeometry(0.16, 0.34, 3.35));
    beamGeo.translate(0, 0.72, 0);
    const postGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.95, 0.14));
    postGeo.translate(0, 0.45, 0);

    const railMat = trackMat(
      new THREE.MeshStandardMaterial({ color: "#cbd5e1", metalness: 0.72, roughness: 0.35 }),
    );
    const postMat = trackMat(
      new THREE.MeshStandardMaterial({ color: "#64748b", metalness: 0.65, roughness: 0.45 }),
    );

    const beamInst = new THREE.InstancedMesh(beamGeo, railMat, railPlacements.length);
    const postInst = new THREE.InstancedMesh(postGeo, postMat, railPlacements.length);
    const dummy = new THREE.Object3D();

    railPlacements.forEach((r, i) => {
      dummy.position.set(r.x, r.y, r.z);
      dummy.rotation.set(-r.pitch, r.yaw, 0, "YXZ");
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      beamInst.setMatrixAt(i, dummy.matrix);
      postInst.setMatrixAt(i, dummy.matrix);
    });
    beamInst.instanceMatrix.needsUpdate = true;
    postInst.instanceMatrix.needsUpdate = true;
    beamInst.computeBoundingSphere();
    postInst.computeBoundingSphere();
    instancedMeshes.push(beamInst, postInst);
    group.add(beamInst, postInst);
  }

  // Breakable Road Signs
  const placeSignGroup = (
    items: { x: number; y: number; z: number; yaw: number; w: number; h: number }[],
    tex: THREE.Texture,
    postHeight = 2.6,
  ) => {
    if (items.length === 0) return;
    const sPostGeo = trackGeo(new THREE.CylinderGeometry(0.06, 0.07, postHeight, 6));
    sPostGeo.translate(0, postHeight * 0.5, 0);
    const sPostMat = trackMat(
      new THREE.MeshStandardMaterial({ color: "#94a3b8", metalness: 0.6, roughness: 0.4 }),
    );
    const boardGeo = trackGeo(new THREE.BoxGeometry(1, 1, 0.08));
    const boardMat = trackMat(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5 }));

    const postInst = new THREE.InstancedMesh(sPostGeo, sPostMat, items.length);
    const boardInst = new THREE.InstancedMesh(boardGeo, boardMat, items.length);
    const dummy = new THREE.Object3D();

    items.forEach((item, i) => {
      dummy.position.set(item.x, item.y, item.z);
      dummy.rotation.set(0, item.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      postInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(item.x, item.y + postHeight + item.h * 0.45, item.z);
      dummy.scale.set(item.w, item.h, 1);
      dummy.updateMatrix();
      boardInst.setMatrixAt(i, dummy.matrix);

      const propId = addBreakableProp(colliders, {
        kind: "sign",
        x: item.x,
        y: item.y,
        z: item.z,
        yaw: item.yaw,
        radius: 0.36,
        height: postHeight + item.h,
      });
      breakableVisuals.set(propId, {
        kind: "sign",
        instIndex: i,
        x: item.x,
        y: item.y,
        z: item.z,
        yaw: item.yaw,
        w: item.w,
        h: item.h,
        postHeight,
        postInst,
        boardInst,
        postGeo: sPostGeo,
        boardGeo,
        postMat: sPostMat,
        boardMat,
        detached: false,
      });
    });
    postInst.instanceMatrix.needsUpdate = true;
    boardInst.instanceMatrix.needsUpdate = true;
    postInst.computeBoundingSphere();
    boardInst.computeBoundingSphere();
    instancedMeshes.push(postInst, boardInst);
    group.add(postInst, boardInst);
  };

  const chevronSigns: { x: number; y: number; z: number; yaw: number; w: number; h: number }[] = [];
  for (let s = 0; s < path.totalLength; s += 24) {
    if (nearJunction(s)) continue;
    const p = samplePath(path, s);
    if (Math.abs(p.curvature) < 0.0066) continue;
    chevronSigns.push({
      x: p.x + p.rx * 12.1,
      y: p.y + road.maxY,
      z: p.z + p.rz * 12.1,
      yaw: p.heading + Math.PI,
      w: 1.5,
      h: 1.5,
    });
  }
  placeSignGroup(chevronSigns, textures.signChevron, 1.8);

  const speedSigns: { x: number; y: number; z: number; yaw: number; w: number; h: number }[] = [];
  const quarter = path.totalLength * 0.25;
  for (let q = 0; q < 4; q++) {
    const signS = q === 0 ? 74 : q * quarter + 48;
    const p = samplePath(path, signS);
    speedSigns.push({
      x: p.x + p.rx * 11.4,
      y: p.y + road.maxY,
      z: p.z + p.rz * 11.4,
      yaw: p.heading + Math.PI,
      w: 1.4,
      h: 1.4,
    });
  }
  placeSignGroup(speedSigns, textures.signSpeed, 2.4);

  const citySigns: { x: number; y: number; z: number; yaw: number; w: number; h: number }[] = [];
  for (let q = 0; q < 4; q++) {
    const sApproach = (q * quarter - 42 + path.totalLength) % path.totalLength;
    const p = samplePath(path, sApproach);
    citySigns.push({
      x: p.x + p.rx * 11.6,
      y: p.y + road.maxY,
      z: p.z + p.rz * 11.6,
      yaw: p.heading + Math.PI,
      w: 3.4,
      h: 1.7,
    });
  }
  placeSignGroup(citySigns, textures.signCity, 3.1);

  const roundaboutSigns: { x: number; y: number; z: number; yaw: number; w: number; h: number }[] =
    [
      { x: halfStreet + 1.4, y: roadTopY, z: 54, yaw: 0, w: 1.4, h: 1.4 },
      { x: -halfStreet - 1.4, y: roadTopY, z: -54, yaw: Math.PI, w: 1.4, h: 1.4 },
      { x: 54, y: roadTopY, z: -halfStreet - 1.4, yaw: Math.PI / 2, w: 1.4, h: 1.4 },
      { x: -54, y: roadTopY, z: halfStreet + 1.4, yaw: -Math.PI / 2, w: 1.4, h: 1.4 },
    ];
  placeSignGroup(roundaboutSigns, textures.signRoundabout, 2.4);

  // Smashable Roadside Bollards along both highway shoulders (leaving garage apron open)
  const bollards: PropPlacement[] = [];
  for (let s = 14; s < path.totalLength; s += 26) {
    if (nearJunction(s)) continue;
    const p = samplePath(path, s);
    for (const side of [-1, 1] as const) {
      if (side > 0 && nearGarageOpening(s)) continue;
      const d = side * 10.95;
      bollards.push({
        x: p.x + p.rx * d,
        y: p.y + road.maxY,
        z: p.z + p.rz * d,
        yaw: p.heading,
      });
    }
  }
  if (bollards.length > 0) {
    const bPostGeo = trackGeo(new THREE.CylinderGeometry(0.11, 0.125, 1.02, 8));
    bPostGeo.translate(0, 0.51, 0);
    const bCollarGeo = trackGeo(new THREE.CylinderGeometry(0.118, 0.118, 0.22, 8));
    bCollarGeo.translate(0, 0.82, 0);

    const bPostMat = trackMat(
      new THREE.MeshStandardMaterial({ color: "#f8fafc", roughness: 0.45, metalness: 0.08 }),
    );
    const bCollarMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: "#ef4444",
        emissive: new THREE.Color("#dc2626"),
        emissiveIntensity: 0.35,
        roughness: 0.35,
      }),
    );

    const bPostInst = new THREE.InstancedMesh(bPostGeo, bPostMat, bollards.length);
    const bCollarInst = new THREE.InstancedMesh(bCollarGeo, bCollarMat, bollards.length);
    const dummy = new THREE.Object3D();

    bollards.forEach((b, i) => {
      dummy.position.set(b.x, b.y, b.z);
      dummy.rotation.set(0, b.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bPostInst.setMatrixAt(i, dummy.matrix);
      bCollarInst.setMatrixAt(i, dummy.matrix);

      const propId = addBreakableProp(colliders, {
        kind: "bollard",
        x: b.x,
        y: b.y,
        z: b.z,
        yaw: b.yaw,
        radius: 0.28,
        height: 1.05,
      });
      breakableVisuals.set(propId, {
        kind: "bollard",
        instIndex: i,
        x: b.x,
        y: b.y,
        z: b.z,
        yaw: b.yaw,
        postInst: bPostInst,
        collarInst: bCollarInst,
        postGeo: bPostGeo,
        collarGeo: bCollarGeo,
        postMat: bPostMat,
        collarMat: bCollarMat,
        detached: false,
      });
    });
    bPostInst.instanceMatrix.needsUpdate = true;
    bCollarInst.instanceMatrix.needsUpdate = true;
    bPostInst.computeBoundingSphere();
    bCollarInst.computeBoundingSphere();
    instancedMeshes.push(bPostInst, bCollarInst);
    group.add(bPostInst, bCollarInst);
  }

  // Distant Mountains Ring
  const mountainGeo = trackGeo(buildHorizonMountainsGeometry());
  const mountainMat = trackMat(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 0.95,
      metalness: 0,
    }),
  );
  group.add(new THREE.Mesh(mountainGeo, mountainMat));

  // Pooled Impact Spark System (single InstancedMesh draw call)
  const sparkGeo = trackGeo(new THREE.BoxGeometry(0.09, 0.09, 0.42));
  const sparkMat = trackMat(new THREE.MeshBasicMaterial({ color: "#ffffff" }));
  const sparkInst = new THREE.InstancedMesh(sparkGeo, sparkMat, MAX_SPARKS);
  sparkInst.frustumCulled = false;
  const sparks: SparkParticle[] = Array.from({ length: MAX_SPARKS }, () => ({
    active: false,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    age: 0,
    life: 0.5,
  }));
  const sparkColors = [
    new THREE.Color("#ffd166"),
    new THREE.Color("#ff9f1c"),
    new THREE.Color("#fff3b0"),
  ];
  for (let i = 0; i < MAX_SPARKS; i++) {
    sparkInst.setMatrixAt(i, _zeroMat);
    sparkInst.setColorAt(i, sparkColors[i % sparkColors.length]!);
  }
  sparkInst.instanceMatrix.needsUpdate = true;
  if (sparkInst.instanceColor) sparkInst.instanceColor.needsUpdate = true;
  instancedMeshes.push(sparkInst);
  group.add(sparkInst);

  let sparkCursor = 0;
  const emitSparks = (
    x: number,
    y: number,
    z: number,
    vxBase: number,
    vzBase: number,
    count: number,
  ) => {
    for (let i = 0; i < count; i++) {
      const sp = sparks[sparkCursor]!;
      sparkCursor = (sparkCursor + 1) % MAX_SPARKS;
      sp.active = true;
      sp.x = x + (Math.random() - 0.5) * 0.4;
      sp.y = y + 0.35 + Math.random() * 0.6;
      sp.z = z + (Math.random() - 0.5) * 0.4;
      const angle = Math.random() * Math.PI * 2;
      const spread = 3.5 + Math.random() * 7.5;
      sp.vx = vxBase * 0.55 + Math.cos(angle) * spread;
      sp.vy = 3.5 + Math.random() * 7.5;
      sp.vz = vzBase * 0.55 + Math.sin(angle) * spread;
      sp.age = 0;
      sp.life = 0.35 + Math.random() * 0.4;
    }
  };

  // Detached Flying Poles & Signs Pool
  const flyingPoles: FlyingPole[] = [];

  const spawnDetachedPole = (vis: BreakableVisual, event: CollisionEvent) => {
    if (vis.detached) return;
    vis.detached = true;

    const pivotGroup = new THREE.Group();
    let pivotY = 1.5;

    if (vis.kind === "lamp") {
      vis.poleInst.setMatrixAt(vis.instIndex, _zeroMat);
      vis.armInst.setMatrixAt(vis.instIndex, _zeroMat);
      vis.headInst.setMatrixAt(vis.instIndex, _zeroMat);
      vis.poleInst.instanceMatrix.needsUpdate = true;
      vis.armInst.instanceMatrix.needsUpdate = true;
      vis.headInst.instanceMatrix.needsUpdate = true;

      pivotY = LAMP_HEIGHT * 0.45;
      const poleMesh = new THREE.Mesh(vis.poleGeo, vis.poleMat);
      const armMesh = new THREE.Mesh(vis.armGeo, vis.poleMat);
      const headMesh = new THREE.Mesh(vis.headGeo, vis.brokenBulbMat);
      poleMesh.position.y = -pivotY;
      armMesh.position.y = -pivotY;
      headMesh.position.y = -pivotY;
      pivotGroup.add(poleMesh, armMesh, headMesh);
    } else if (vis.kind === "sign") {
      vis.postInst.setMatrixAt(vis.instIndex, _zeroMat);
      vis.boardInst.setMatrixAt(vis.instIndex, _zeroMat);
      vis.postInst.instanceMatrix.needsUpdate = true;
      vis.boardInst.instanceMatrix.needsUpdate = true;

      pivotY = vis.postHeight * 0.55;
      const postMesh = new THREE.Mesh(vis.postGeo, vis.postMat);
      postMesh.position.y = -pivotY;
      const boardMesh = new THREE.Mesh(vis.boardGeo, vis.boardMat);
      boardMesh.scale.set(vis.w, vis.h, 1);
      boardMesh.position.y = vis.postHeight + vis.h * 0.45 - pivotY;
      pivotGroup.add(postMesh, boardMesh);
    } else {
      vis.postInst.setMatrixAt(vis.instIndex, _zeroMat);
      vis.collarInst.setMatrixAt(vis.instIndex, _zeroMat);
      vis.postInst.instanceMatrix.needsUpdate = true;
      vis.collarInst.instanceMatrix.needsUpdate = true;

      pivotY = 0.52;
      const postMesh = new THREE.Mesh(vis.postGeo, vis.postMat);
      postMesh.position.y = -pivotY;
      const collarMesh = new THREE.Mesh(vis.collarGeo, vis.collarMat);
      collarMesh.position.y = -pivotY;
      pivotGroup.add(postMesh, collarMesh);
    }

    const startY = vis.y + pivotY;
    pivotGroup.position.set(vis.x, startY, vis.z);
    pivotGroup.rotation.set(0, vis.yaw, 0);
    group.add(pivotGroup);

    const speed = Math.max(11, Math.hypot(event.carVx, event.carVz));
    const ux = event.carVx / speed;
    const uz = event.carVz / speed;
    const sideX = -uz;
    const sideZ = ux;
    const lateralKick = (Math.random() - 0.5) * 4.5;

    // Spin axis roughly perpendicular to travel direction so pole tumbles forward overhead
    const spinAxis = new THREE.Vector3(uz, (Math.random() - 0.5) * 0.45, -ux).normalize();

    if (flyingPoles.length >= MAX_FLYING_POLES) {
      const oldest = flyingPoles.shift()!;
      group.remove(oldest.mesh);
    }

    flyingPoles.push({
      mesh: pivotGroup,
      x: vis.x,
      y: startY,
      z: vis.z,
      vx: event.carVx * 1.18 + sideX * lateralKick,
      vy: 5.5 + speed * 0.28 + Math.random() * 2.2,
      vz: event.carVz * 1.18 + sideZ * lateralKick,
      halfLen: pivotY,
      spinAxis,
      spinRate: 6.5 + speed * 0.22,
      bounces: 0,
      settled: false,
    });
  };

  const stepDynamics = (
    dt: number,
    events: CollisionEvent[],
    groundFn: (x: number, z: number) => number | null,
  ) => {
    for (const ev of events) {
      if (ev.kind === "pole_break" && ev.propId !== undefined) {
        const vis = breakableVisuals.get(ev.propId);
        if (vis) spawnDetachedPole(vis, ev);
        emitSparks(ev.x, ev.y + 0.5, ev.z, ev.carVx, ev.carVz, 24);
      } else if (ev.kind === "solid" && ev.impactSpeed > 6) {
        emitSparks(ev.x, ev.y + 0.2, ev.z, ev.carVx, ev.carVz, 8);
      }
    }

    // Step flying detached poles
    for (const p of flyingPoles) {
      if (p.settled) continue;
      p.vy -= 28 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      if (p.spinRate > 0.05) {
        _dq.setFromAxisAngle(p.spinAxis, p.spinRate * dt);
        p.mesh.quaternion.premultiply(_dq);
      }

      const floor = groundFn(p.x, p.z) ?? CITY_Y;
      _upWorld.set(0, 1, 0).applyQuaternion(p.mesh.quaternion);
      const clearance = 0.22 + Math.abs(_upWorld.y) * p.halfLen;

      if (p.y <= floor + clearance) {
        p.y = floor + clearance;
        if (p.vy < -2.2 && p.bounces < 3) {
          p.vy = -p.vy * 0.42;
          p.vx *= 0.68;
          p.vz *= 0.68;
          p.spinRate *= 0.62;
          p.bounces++;
          if (p.bounces === 1) {
            emitSparks(p.x, floor, p.z, p.vx, p.vz, 6);
          }
        } else {
          p.vy = 0;
          p.vx *= Math.exp(-5.5 * dt);
          p.vz *= Math.exp(-5.5 * dt);
          p.spinRate *= Math.exp(-6 * dt);
          // Ease tilted pole toward lying flat on the ground
          if (Math.abs(_upWorld.y) > 0.08 && p.spinRate < 1.2) {
            _dq.setFromAxisAngle(p.spinAxis, _upWorld.y * 4 * dt);
            p.mesh.quaternion.premultiply(_dq);
          }
          if (Math.hypot(p.vx, p.vz) < 0.15 && p.spinRate < 0.25) {
            p.settled = true;
          }
        }
      }

      p.mesh.position.set(p.x, p.y, p.z);
    }

    // Step spark particles
    let sparksDirty = false;
    for (let i = 0; i < MAX_SPARKS; i++) {
      const sp = sparks[i]!;
      if (!sp.active) continue;
      sparksDirty = true;
      sp.age += dt;
      if (sp.age >= sp.life) {
        sp.active = false;
        sparkInst.setMatrixAt(i, _zeroMat);
        continue;
      }
      sp.vy -= 26 * dt;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.z += sp.vz * dt;

      const floor = groundFn(sp.x, sp.z) ?? CITY_Y;
      if (sp.y < floor + 0.06) {
        sp.y = floor + 0.06;
        if (sp.vy < 0) sp.vy = -sp.vy * 0.45;
        sp.vx *= 0.78;
        sp.vz *= 0.78;
      }

      const tLeft = 1 - sp.age / sp.life;
      _sparkDummy.position.set(sp.x, sp.y, sp.z);
      _sparkDir.set(sp.vx, sp.vy, sp.vz);
      if (_sparkDir.lengthSq() > 0.01) {
        _sparkDir.normalize();
        _sparkDummy.quaternion.setFromUnitVectors(_zAxis, _sparkDir);
      }
      const scale = 0.4 + 0.8 * tLeft;
      _sparkDummy.scale.set(
        scale,
        scale,
        scale * (1 + Math.min(2, Math.hypot(sp.vx, sp.vz) * 0.08)),
      );
      _sparkDummy.updateMatrix();
      sparkInst.setMatrixAt(i, _sparkDummy.matrix);
    }
    if (sparksDirty) {
      sparkInst.instanceMatrix.needsUpdate = true;
    }
  };

  return {
    group,
    groundParts,
    stepDynamics,
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const inst of instancedMeshes) inst.dispose();
    },
  };
}
