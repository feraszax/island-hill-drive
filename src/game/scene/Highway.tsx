import { useEffect, useState } from "react";
import { useGLTF } from "@react-three/drei";
import * as THREE from "three";
import { game, ground, resetCar, setGarageMode } from "../store";
import { addSolidCircle, createWorldColliders } from "../sim/colliders";
import {
  createHeightField,
  fillHoles,
  rasterizeTriangles,
  type HeightField,
} from "../sim/heightfield";
import { createRoadGraph } from "../sim/gps";
import {
  createHighwayPath,
  GARAGE_HIGHWAY_S,
  getGarageSpec,
  getLaneSpawn,
  samplePath,
  type GarageSpec,
  type HighwayPath,
} from "../sim/highway";
import { createCityTextures } from "./cityTextures";
import { buildCity } from "./cityBuilder";
import { buildGarage } from "./garageBuilder";

const ROAD_MODEL_URL = "/road1-v1.glb";
const TILE_COUNT = 10;
const SEGS_X = 64;
const SEGS_Z = 4;
const CELL = 1;
/** Inner right lane center on the 20m wide 4-lane highway (~2.5 m / 29.14 m slab width). */
const RIGHT_LANE_SHARE = 0.0858;
const WIDE_HIGHWAY_WIDTH = 20.0;

interface RoadSpec {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  length: number;
  width: number;
  centerZ: number;
  material: THREE.Material | THREE.Material[];
}

interface TreeSource {
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  scale: THREE.Vector3;
  isBark: boolean;
  isLeaf: boolean;
}

function isLeafMaterial(material: THREE.Material): boolean {
  const name = material.name.toLowerCase();
  return (
    name.includes("leaves") ||
    name.includes("leaf") ||
    material.alphaTest > 0 ||
    material.transparent
  );
}

function isBarkMaterial(material: THREE.Material): boolean {
  const name = material.name.toLowerCase();
  return name.includes("bark") || name.includes("trunk") || name.includes("wood");
}

function configureLeafMaterial(material: THREE.Material) {
  if (isLeafMaterial(material)) {
    material.side = THREE.DoubleSide;
    material.alphaTest = 0.5;
    material.transparent = false;
    material.depthWrite = true;
    material.needsUpdate = true;
  }
}

function inspectRoadModel(scene: THREE.Object3D): {
  road: RoadSpec;
  trees: TreeSource[];
  missingTrunkLocalPositions: { x: number; z: number }[];
} {
  scene.updateWorldMatrix(true, true);

  let roadMesh: THREE.Mesh | null = null;
  const trees: TreeSource[] = [];

  scene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      configureLeafMaterial(m);
    }

    if (obj.name === "prisma-m0" || mats.some((m) => m.name === "Material")) {
      roadMesh = obj;
    } else {
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      const scale = new THREE.Vector3();
      obj.matrixWorld.decompose(pos, quat, scale);
      const hasBark = mats.some((m) => isBarkMaterial(m));
      const hasLeaf = mats.some((m) => isLeafMaterial(m));
      trees.push({
        geometry: obj.geometry as THREE.BufferGeometry,
        material: obj.material,
        pos,
        quat,
        scale,
        isBark: hasBark,
        isLeaf: hasLeaf,
      });
    }
  });

  if (!roadMesh) {
    throw new Error("Road mesh not found in road1-v1.glb");
  }

  const foundRoad = roadMesh as THREE.Mesh;
  const box = new THREE.Box3().setFromObject(foundRoad);
  const roadMats = Array.isArray(foundRoad.material) ? foundRoad.material : [foundRoad.material];
  for (const m of roadMats) {
    if (m instanceof THREE.MeshStandardMaterial && m.map) {
      m.map.anisotropy = 8;
      m.map.needsUpdate = true;
    }
  }

  const barks = trees.filter((t) => t.isBark);
  const missingTrunkLocalPositions: { x: number; z: number }[] = [];
  for (const t of trees) {
    if (!t.isLeaf) continue;
    const hasMatchingBark = barks.some(
      (b) => Math.hypot(b.pos.x - t.pos.x, b.pos.z - t.pos.z) < 0.85,
    );
    if (!hasMatchingBark) {
      missingTrunkLocalPositions.push({
        x: t.pos.x + 0.12,
        z: t.pos.z + 0.12,
      });
    }
  }

  return {
    road: {
      minX: box.min.x,
      maxX: box.max.x,
      minY: box.min.y,
      maxY: box.max.y,
      minZ: box.min.z,
      maxZ: box.max.z,
      length: box.max.x - box.min.x,
      width: box.max.z - box.min.z,
      centerZ: (box.min.z + box.max.z) * 0.5,
      material: foundRoad.material,
    },
    trees,
    missingTrunkLocalPositions,
  };
}

function buildRoadTileGeometry(path: HighwayPath, road: RoadSpec, s0: number) {
  const halfW = road.width * 0.5;
  const topY = road.maxY;
  const botY = Math.min(road.minY, topY - 0.12);

  const cols = SEGS_X + 1;
  const rows = SEGS_Z + 1;
  const topVertCount = cols * rows;
  const rimVertCount = cols * 2 * 2;
  const totalVerts = topVertCount + rimVertCount;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const topIndices: number[] = [];
  const allIndices: number[] = [];

  const nrm = new THREE.Vector3();

  for (let ix = 0; ix <= SEGS_X; ix++) {
    const u = ix / SEGS_X;
    const s = s0 + u * road.length;
    const p = samplePath(path, s);

    nrm.set(p.rz * p.slope, p.rx * p.tz - p.rz * p.tx, -p.rx * p.slope).normalize();
    if (nrm.y < 0) nrm.negate();

    for (let iz = 0; iz <= SEGS_Z; iz++) {
      const v = iz / SEGS_Z;
      const d = -halfW + v * road.width;
      const idx = ix * rows + iz;

      positions[idx * 3] = p.x + p.rx * d;
      positions[idx * 3 + 1] = p.y + topY;
      positions[idx * 3 + 2] = p.z + p.rz * d;

      normals[idx * 3] = nrm.x;
      normals[idx * 3 + 1] = nrm.y;
      normals[idx * 3 + 2] = nrm.z;

      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
    }
  }

  for (let ix = 0; ix < SEGS_X; ix++) {
    for (let iz = 0; iz < SEGS_Z; iz++) {
      const a = ix * rows + iz;
      const b = ix * rows + iz + 1;
      const c = (ix + 1) * rows + iz;
      const d = (ix + 1) * rows + iz + 1;
      topIndices.push(a, b, c, b, d, c);
      allIndices.push(a, b, c, b, d, c);
    }
  }

  let rimOffset = topVertCount;
  for (const side of [-1, 1] as const) {
    const d = side * halfW;
    const vUv = side < 0 ? 0 : 1;
    const base = rimOffset;
    for (let ix = 0; ix <= SEGS_X; ix++) {
      const u = ix / SEGS_X;
      const s = s0 + u * road.length;
      const p = samplePath(path, s);
      const wx = p.x + p.rx * d;
      const wz = p.z + p.rz * d;

      const topIdx = base + ix * 2;
      const botIdx = topIdx + 1;

      positions[topIdx * 3] = wx;
      positions[topIdx * 3 + 1] = p.y + topY;
      positions[topIdx * 3 + 2] = wz;
      positions[botIdx * 3] = wx;
      positions[botIdx * 3 + 1] = p.y + botY;
      positions[botIdx * 3 + 2] = wz;

      normals[topIdx * 3] = p.rx * side;
      normals[topIdx * 3 + 1] = 0;
      normals[topIdx * 3 + 2] = p.rz * side;
      normals[botIdx * 3] = p.rx * side;
      normals[botIdx * 3 + 1] = 0;
      normals[botIdx * 3 + 2] = p.rz * side;

      uvs[topIdx * 2] = u;
      uvs[topIdx * 2 + 1] = vUv;
      uvs[botIdx * 2] = u;
      uvs[botIdx * 2 + 1] = vUv;
    }

    for (let ix = 0; ix < SEGS_X; ix++) {
      const t0 = base + ix * 2;
      const b0 = t0 + 1;
      const t1 = t0 + 2;
      const b1 = t0 + 3;
      if (side > 0) {
        allIndices.push(t0, b0, t1, b0, b1, t1);
      } else {
        allIndices.push(t0, t1, b0, b0, t1, b1);
      }
    }
    rimOffset += cols * 2;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(allIndices);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  return {
    geometry,
    topPositions: positions.subarray(0, topVertCount * 3),
    topIndices,
  };
}

function buildEmbankmentGeometry(path: HighwayPath, road: RoadSpec): THREE.BufferGeometry {
  const segs = TILE_COUNT * 48;
  const halfW = road.width * 0.5;
  const skirtOut = halfW + 24;
  const floorY = -1.8;

  const vertsPerRow = 4;
  const positions = new Float32Array((segs + 1) * vertsPerRow * 3);
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const s = (i / segs) * path.totalLength;
    const p = samplePath(path, s);
    const topY = p.y + road.minY - 0.02;
    const base = i * vertsPerRow;

    const offsets = [-skirtOut, -halfW + 0.1, halfW - 0.1, skirtOut];
    const ys = [floorY, topY, topY, floorY];

    for (let k = 0; k < 4; k++) {
      const idx = (base + k) * 3;
      positions[idx] = p.x + p.rx * offsets[k]!;
      positions[idx + 1] = ys[k]!;
      positions[idx + 2] = p.z + p.rz * offsets[k]!;
    }
  }

  for (let i = 0; i < segs; i++) {
    const r0 = i * vertsPerRow;
    const r1 = (i + 1) * vertsPerRow;
    indices.push(r0, r0 + 1, r1, r0 + 1, r1 + 1, r1);
    indices.push(r0 + 2, r0 + 3, r1 + 2, r0 + 3, r1 + 3, r1 + 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** Builds the wide 20m multi-lane highway asphalt overlay along the entire closed loop. */
function buildWideHighwayGeometry(path: HighwayPath, road: RoadSpec): THREE.BufferGeometry {
  const segs = TILE_COUNT * SEGS_X;
  const halfW = WIDE_HIGHWAY_WIDTH * 0.5;
  const cols = segs + 1;
  const rows = 5;
  const positions = new Float32Array(cols * rows * 3);
  const normals = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  const indices: number[] = [];
  const nrm = new THREE.Vector3();

  for (let ix = 0; ix <= segs; ix++) {
    const s = (ix / segs) * path.totalLength;
    const p = samplePath(path, s);
    nrm.set(p.rz * p.slope, p.rx * p.tz - p.rz * p.tx, -p.rx * p.slope).normalize();
    if (nrm.y < 0) nrm.negate();

    for (let iz = 0; iz < rows; iz++) {
      const u = iz / (rows - 1);
      const d = -halfW + u * WIDE_HIGHWAY_WIDTH;
      const idx = ix * rows + iz;

      positions[idx * 3] = p.x + p.rx * d;
      positions[idx * 3 + 1] = p.y + road.maxY + 0.014;
      positions[idx * 3 + 2] = p.z + p.rz * d;

      normals[idx * 3] = nrm.x;
      normals[idx * 3 + 1] = nrm.y;
      normals[idx * 3 + 2] = nrm.z;

      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = s / 18;
    }
  }

  for (let ix = 0; ix < segs; ix++) {
    for (let iz = 0; iz < rows - 1; iz++) {
      const a = ix * rows + iz;
      const b = ix * rows + iz + 1;
      const c = (ix + 1) * rows + iz;
      const d = (ix + 1) * rows + iz + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

/** Builds raised red-and-white shoulder curbs along both edges of the wide highway, leaving junctions open. */
function buildShoulderCurbsGeometry(path: HighwayPath, road: RoadSpec): THREE.BufferGeometry {
  const segs = TILE_COUNT * SEGS_X;
  const ds = path.totalLength / segs;
  const quarter = path.totalLength * 0.25;
  const halfW = WIDE_HIGHWAY_WIDTH * 0.5;
  const curbW = 0.58;
  const curbH = 0.095;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const isJunctionGap = (s: number) => {
    const rem = ((s % quarter) + quarter) % quarter;
    return rem < 17 || quarter - rem < 17;
  };
  const isGarageGap = (s: number) => {
    const d = Math.abs(s - GARAGE_HIGHWAY_S);
    return d < 16 || path.totalLength - d < 16;
  };

  for (const side of [-1, 1] as const) {
    const dInner = side * halfW;
    const dOuter = side * (halfW + curbW);
    for (let i = 0; i < segs; i++) {
      const s0 = i * ds;
      const s1 = (i + 1) * ds;
      const midS = (s0 + s1) * 0.5;
      if (isJunctionGap(midS)) continue;
      if (side > 0 && isGarageGap(midS)) continue;

      const p0 = samplePath(path, s0);
      const p1 = samplePath(path, s1);
      const y0 = p0.y + road.maxY;
      const y1 = p1.y + road.maxY;
      const v0 = s0 / 4.0;
      const v1 = s1 / 4.0;

      const base = positions.length / 3;
      // 0: s0 inner low, 1: s0 outer raised, 2: s1 inner low, 3: s1 outer raised
      positions.push(
        p0.x + p0.rx * dInner,
        y0 + 0.015,
        p0.z + p0.rz * dInner,
        p0.x + p0.rx * dOuter,
        y0 + curbH,
        p0.z + p0.rz * dOuter,
        p1.x + p1.rx * dInner,
        y1 + 0.015,
        p1.z + p1.rz * dInner,
        p1.x + p1.rx * dOuter,
        y1 + curbH,
        p1.z + p1.rz * dOuter,
      );
      uvs.push(0, v0, 1, v0, 0, v1, 1, v1);
      if (side > 0) {
        indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      } else {
        indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

function blocksBranchEntrance(
  wx: number,
  wz: number,
  lateralD: number,
  garage: GarageSpec,
): boolean {
  if (lateralD > 0) {
    return (
      Math.hypot(wx - garage.triggerX, wz - garage.triggerZ) < 20 ||
      Math.hypot(wx - garage.bayX, wz - garage.bayZ) < 19
    );
  }
  return (Math.abs(wx) < 12 && Math.abs(wz) > 350) || (Math.abs(wz) < 12 && Math.abs(wx) > 260);
}

function buildHighway(scene: THREE.Object3D) {
  const { road, trees, missingTrunkLocalPositions } = inspectRoadModel(scene);
  const path = createHighwayPath(road.length, TILE_COUNT);
  const garageSpec = getGarageSpec(path);
  const roadGraph = createRoadGraph(path, road.maxY + 0.08);
  const colliders = createWorldColliders();
  const group = new THREE.Group();

  const roadGeometries: THREE.BufferGeometry[] = [];
  const topSurfaceParts: { positions: Float32Array; indices: number[] }[] = [];
  const bounds = new THREE.Box3();

  for (let k = 0; k < TILE_COUNT; k++) {
    const tile = buildRoadTileGeometry(path, road, k * road.length);
    roadGeometries.push(tile.geometry);
    topSurfaceParts.push({ positions: tile.topPositions, indices: tile.topIndices });
    if (tile.geometry.boundingBox) bounds.union(tile.geometry.boundingBox);

    const mesh = new THREE.Mesh(tile.geometry, road.material);
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  const embankmentGeo = buildEmbankmentGeometry(path, road);
  const embankmentMat = new THREE.MeshStandardMaterial({
    color: "#4f6b2f",
    roughness: 0.95,
    metalness: 0,
  });
  group.add(new THREE.Mesh(embankmentGeo, embankmentMat));

  const dummy = new THREE.Object3D();
  const rotY = new THREE.Quaternion();
  const yAxis = new THREE.Vector3(0, 1, 0);
  const instancedMeshes: THREE.InstancedMesh[] = [];

  for (const src of trees) {
    const localS = src.pos.x - road.minX;
    const lateralD = src.pos.z - road.centerZ;
    const matrices: THREE.Matrix4[] = [];

    for (let k = 0; k < TILE_COUNT; k++) {
      const s = k * road.length + localS;
      const p = samplePath(path, s);
      const wx = p.x + p.rx * lateralD;
      const wz = p.z + p.rz * lateralD;
      if (blocksBranchEntrance(wx, wz, lateralD, garageSpec)) continue;

      dummy.position.set(wx, p.y + src.pos.y, wz);
      rotY.setFromAxisAngle(yAxis, p.heading - Math.PI / 2);
      dummy.quaternion.copy(rotY).multiply(src.quat);
      dummy.scale.copy(src.scale);
      dummy.updateMatrix();
      matrices.push(dummy.matrix.clone());

      // Register solid trunk collider for every highway tree once (on its canopy mesh)
      if (src.isLeaf) {
        const trunkS = k * road.length + (src.pos.x + 0.12 - road.minX);
        const trunkD = src.pos.z + 0.12 - road.centerZ;
        const tp = samplePath(path, trunkS);
        addSolidCircle(colliders, {
          x: tp.x + tp.rx * trunkD,
          z: tp.z + tp.rz * trunkD,
          r: 0.48,
        });
      }
    }

    if (matrices.length === 0) continue;
    const inst = new THREE.InstancedMesh(src.geometry, src.material, matrices.length);
    matrices.forEach((m, i) => inst.setMatrixAt(i, m));
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    instancedMeshes.push(inst);
    group.add(inst);
  }

  // Generate solid brown cylinder trunks for every road1-v1 tree canopy lacking a Bark mesh
  const trunkHeight = 4.0;
  const generatedTrunkGeo = new THREE.CylinderGeometry(0.24, 0.42, trunkHeight, 10);
  generatedTrunkGeo.translate(0, road.minY - 0.15 + trunkHeight * 0.5, 0);
  const generatedTrunkMat = new THREE.MeshStandardMaterial({
    color: "#6b4423",
    roughness: 0.95,
    metalness: 0,
  });

  if (missingTrunkLocalPositions.length > 0) {
    const trunkMatrices: THREE.Matrix4[] = [];
    for (const pos of missingTrunkLocalPositions) {
      const localS = pos.x - road.minX;
      const lateralD = pos.z - road.centerZ;
      for (let k = 0; k < TILE_COUNT; k++) {
        const s = k * road.length + localS;
        const p = samplePath(path, s);
        const wx = p.x + p.rx * lateralD;
        const wz = p.z + p.rz * lateralD;
        if (blocksBranchEntrance(wx, wz, lateralD, garageSpec)) continue;

        dummy.position.set(wx, p.y, wz);
        dummy.rotation.set(0, p.heading, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        trunkMatrices.push(dummy.matrix.clone());
      }
    }

    if (trunkMatrices.length > 0) {
      const trunkInst = new THREE.InstancedMesh(
        generatedTrunkGeo,
        generatedTrunkMat,
        trunkMatrices.length,
      );
      trunkMatrices.forEach((m, i) => trunkInst.setMatrixAt(i, m));
      trunkInst.instanceMatrix.needsUpdate = true;
      trunkInst.computeBoundingSphere();
      instancedMeshes.push(trunkInst);
      group.add(trunkInst);
    }
  }

  // Build downtown city, expanded roads, wide 4-lane highway surface, shoulder curbs, bollards, and mountains
  const textures = createCityTextures();
  const wideHighwayGeo = buildWideHighwayGeometry(path, road);
  const wideHighwayMat = new THREE.MeshStandardMaterial({
    map: textures.highwayAsphalt,
    roughnessMap: textures.asphaltRoughness,
    bumpMap: textures.asphaltBump,
    bumpScale: 0.045,
    roughness: 0.72,
    metalness: 0.08,
    envMapIntensity: 1.18,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const wideHighwayMesh = new THREE.Mesh(wideHighwayGeo, wideHighwayMat);
  wideHighwayMesh.receiveShadow = true;
  group.add(wideHighwayMesh);

  const curbGeo = buildShoulderCurbsGeometry(path, road);
  const curbMat = new THREE.MeshStandardMaterial({
    map: textures.curbStripe,
    roughness: 0.65,
    metalness: 0.04,
  });
  const curbMesh = new THREE.Mesh(curbGeo, curbMat);
  curbMesh.receiveShadow = true;
  group.add(curbMesh);

  const city = buildCity(path, road, textures, colliders);
  group.add(city.group);

  const garage = buildGarage(garageSpec, road.maxY, textures, colliders);
  group.add(garage.group);

  // HeightField holds only drivable surfaces & terrain (no wall ledges that would pop the chase camera)
  bounds.expandByPoint(new THREE.Vector3(-340, 0, -410));
  bounds.expandByPoint(new THREE.Vector3(340, 0, 410));

  const field: HeightField = createHeightField(
    bounds.min.x - 4,
    bounds.min.z - 4,
    bounds.max.x + 4,
    bounds.max.z + 4,
    CELL,
  );
  for (const part of garage.groundParts) {
    rasterizeTriangles(field, part.positions, part.indices);
  }
  for (const part of city.groundParts) {
    rasterizeTriangles(field, part.positions, part.indices);
  }
  rasterizeTriangles(
    field,
    wideHighwayGeo.getAttribute("position").array as ArrayLike<number>,
    wideHighwayGeo.getIndex() ? (wideHighwayGeo.getIndex()!.array as ArrayLike<number>) : null,
  );
  for (const part of topSurfaceParts) {
    rasterizeTriangles(field, part.positions, part.indices);
  }
  rasterizeTriangles(
    field,
    embankmentGeo.getAttribute("position").array as ArrayLike<number>,
    embankmentGeo.getIndex() ? (embankmentGeo.getIndex()!.array as ArrayLike<number>) : null,
  );
  fillHoles(field);

  const spawn = getLaneSpawn(path, path.totalLength - 55, road.width * RIGHT_LANE_SHARE);

  return {
    group,
    field,
    colliders,
    city,
    garage,
    garageSpec,
    roadGraph,
    spawn,
    dispose() {
      for (const g of roadGeometries) g.dispose();
      embankmentGeo.dispose();
      embankmentMat.dispose();
      wideHighwayGeo.dispose();
      wideHighwayMat.dispose();
      curbGeo.dispose();
      curbMat.dispose();
      generatedTrunkGeo.dispose();
      generatedTrunkMat.dispose();
      for (const inst of instancedMeshes) inst.dispose();
      garage.dispose();
      city.dispose();
      textures.dispose();
    },
  };
}

export function Highway() {
  const { scene } = useGLTF(ROAD_MODEL_URL);
  const [group, setGroup] = useState<THREE.Group | null>(null);

  useEffect(() => {
    const built = buildHighway(scene);
    game.field = built.field;
    game.colliders = built.colliders;
    game.roadGraph = built.roadGraph;
    game.garage.spec = built.garageSpec;
    game.stepDynamics = (dt, events) => built.city.stepDynamics(dt, events, ground);
    game.stepGarageDoor = (targetOpen, dt) => {
      built.garage.stepDoor(targetOpen, dt);
      game.garage.doorOpen = built.garage.getDoorOpen();
    };
    game.spawn = built.spawn;
    resetCar();
    game.garage.origin = "showroom";
    setGarageMode("showroom");
    setGroup(built.group);
    return () => {
      game.field = null;
      game.colliders = null;
      game.roadGraph = null;
      game.garage.spec = null;
      game.stepDynamics = null;
      game.stepGarageDoor = null;
      game.car = null;
      setGroup(null);
      built.dispose();
    };
  }, [scene]);

  return group ? <primitive object={group} /> : null;
}

useGLTF.preload(ROAD_MODEL_URL);
