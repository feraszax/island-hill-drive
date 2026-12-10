import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import * as THREE from "three";
import { getCarCatalogEntry } from "../cars";
import porscheModel from "@/assets/models/porsche-911.glb.asset.json";
import {
  playBlinkerTick,
  playExhaustBackfire,
  playGarageDoorSound,
  playPoleBreak,
  playSolidThud,
  updateEngineAudio,
  updateTireScreech,
} from "../audio/crashAudio";
import { checkNearMiss } from "../sim/colliders";
import { stepCar } from "../sim/car";
import { computeGpsRoute, measureRouteDistance, type RoadPoint } from "../sim/gps";
import {
  clearGpsWaypoint,
  game,
  ground,
  readInput,
  resetCar,
  setGarageMode,
  subscribeSelectedCar,
  type CarCustomization,
} from "../store";

const CAR_LENGTH = 4.5;
/** Each of these nodes holds one axle: both wheels and their brakes in shared meshes. */
const AXLE_NODES = ["Cylinder000", "Cylinder001"];
/** How far the front wheels visibly turn at full lock, radians. */
const WHEEL_STEER_ANGLE = 0.5;
/** A part whose middle sits further than this share of the radius from the hub (a brake caliper) does not spin. */
const SPIN_MAX_OFFSET = 0.15;

// Chase camera: orbits a point above the car, CAM_DISTANCE behind and CAM_RISE above it.
const CAM_DISTANCE = 5.4;
const CAM_PIVOT_HEIGHT = 1.1;
const CAM_RISE = 0.8;
const CAM_RADIUS = Math.hypot(CAM_DISTANCE, CAM_RISE);
const CAM_ELEVATION = Math.atan2(CAM_RISE, CAM_DISTANCE);
const VIEW_RETURN_DELAY = 1.5;
const VIEW_RETURN_RATE = 3;
const VIEW_RETURN_SPEED = 2;
const SEAT = new THREE.Vector3(0.36, 0.93, -0.05);
const INSIDE_FOV = 64;
const OUTSIDE_NEAR = 0.3;
const INSIDE_NEAR = 0.08;
const CAM_YAW_RATE = 4;
const CAM_POS_RATE = 10;
const CAM_LOOK_RATE = 12;
const CAM_LOOK_AHEAD = 2;
const CAM_MIN_CLEARANCE = 0.8;
const BASE_FOV = 60;
const SPEED_FOV = 0.28;

const MAX_SMOKE = 96;
const MAX_EXHAUST_SPARKS = 36;
const MAX_PIPE_BURSTS = 32;
const MAX_GPS_POINTS = 120;

interface Wheel {
  /** Sits on the hub; turns about Y to steer and shifts laterally for wheel offset. */
  steer: THREE.Group;
  /** Tilts about Z for stance camber angle. */
  camber: THREE.Group;
  /** Rolls about its own X, which is the axle. */
  spin: THREE.Group;
  radius: number;
  front: boolean;
  /** +1 for left (+X), -1 for right (-X) */
  sideSign: number;
  baseX: number;
}

interface CarModel {
  root: THREE.Group;
  chassisModel: THREE.Object3D;
  baseModelY: number;
  wheels: Wheel[];
  paintMaterials: THREE.MeshStandardMaterial[];
  windowMaterials: THREE.MeshStandardMaterial[];
  clonedMaterials: THREE.Material[];
}

interface SmokePuff {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  scale0: number;
}

interface ExSpark {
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
const _dummy = new THREE.Object3D();
const _vA = new THREE.Vector3();
const _sunUnit = new THREE.Vector3();
const _sunProbe = new THREE.Vector3();
const _camFwd = new THREE.Vector3();
const _zAxis = new THREE.Vector3(0, 0, 1);
const _paintCol = new THREE.Color();
const _scuffCol = new THREE.Color("#57534e");

/** Cuts a mesh that spans both sides of the car into a left and a right geometry, in car space. */
function splitBySide(mesh: THREE.Mesh): THREE.BufferGeometry[] {
  const src = mesh.geometry as THREE.BufferGeometry;
  const pos = src.getAttribute("position");
  const index = src.index;
  const corners = index ? index.count : pos.count;
  const p = new THREE.Vector3();
  const carX = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    carX[i] = p.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).x;
  }
  const sides: number[][] = [[], []];
  for (let i = 0; i + 2 < corners; i += 3) {
    const a = index ? index.getX(i) : i;
    const b = index ? index.getX(i + 1) : i + 1;
    const c = index ? index.getX(i + 2) : i + 2;
    sides[(carX[a] ?? 0) + (carX[b] ?? 0) + (carX[c] ?? 0) >= 0 ? 0 : 1]?.push(a, b, c);
  }
  return sides
    .filter((list) => list.length > 0)
    .map((list) => {
      const remap = new Map<number, number>();
      const order: number[] = [];
      const newIndex = new Uint32Array(list.length);
      list.forEach((v, i) => {
        let n = remap.get(v);
        if (n === undefined) {
          n = order.length;
          remap.set(v, n);
          order.push(v);
        }
        newIndex[i] = n;
      });
      const out = new THREE.BufferGeometry();
      for (const [name, attr] of Object.entries(src.attributes)) {
        const size = attr.itemSize;
        const data = new Float32Array(order.length * size);
        order.forEach((v, i) => {
          for (let c = 0; c < size; c++) data[i * size + c] = attr.getComponent(v, c);
        });
        out.setAttribute(name, new THREE.BufferAttribute(data, size));
      }
      out.setIndex(new THREE.BufferAttribute(newIndex, 1));
      out.applyMatrix4(mesh.matrixWorld);
      return out;
    });
}

/** Angle from the car's X axis to a wheel's axle, seen from above: the thin direction of the tyre. */
function axleAngle(tyre: THREE.BufferGeometry): number {
  const pos = tyre.getAttribute("position");
  let mx = 0;
  let mz = 0;
  for (let i = 0; i < pos.count; i++) {
    mx += pos.getX(i);
    mz += pos.getZ(i);
  }
  mx /= pos.count;
  mz /= pos.count;
  let cxx = 0;
  let czz = 0;
  let cxz = 0;
  for (let i = 0; i < pos.count; i++) {
    const dx = pos.getX(i) - mx;
    const dz = pos.getZ(i) - mz;
    cxx += dx * dx;
    czz += dz * dz;
    cxz += dx * dz;
  }
  const angle = Math.atan(Math.tan(0.5 * Math.atan2(2 * cxz, cxx - czz) + Math.PI / 2));
  return Math.abs(angle) < 0.7 ? angle : 0;
}

/** Rebuilds one axle as two separate wheels with steer -> camber -> spin hierarchy. */
function buildWheels(axle: THREE.Object3D, root: THREE.Group): Wheel[] {
  const parts: { geometry: THREE.BufferGeometry; material: THREE.Material | THREE.Material[] }[][] =
    [[], []];
  const box = new THREE.Box3();
  const mid = new THREE.Vector3();
  const size = new THREE.Vector3();
  axle.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    for (const geometry of splitBySide(obj)) {
      geometry.computeBoundingBox();
      const left = (geometry.boundingBox ?? box).getCenter(mid).x >= 0;
      parts[left ? 0 : 1]?.push({ geometry, material: obj.material });
    }
  });
  axle.removeFromParent();

  const wheels: Wheel[] = [];
  for (const side of parts) {
    let tyre: THREE.BufferGeometry | null = null;
    let height = 0;
    for (const part of side) {
      const h = (part.geometry.boundingBox ?? box).getSize(size).y;
      if (h > height) {
        height = h;
        tyre = part.geometry;
      }
    }
    if (!tyre) continue;
    const angle = axleAngle(tyre);
    for (const part of side) part.geometry.rotateY(angle);
    tyre.computeBoundingBox();
    const hub = (tyre.boundingBox ?? box).getCenter(new THREE.Vector3());
    const radius = height / 2;

    const steer = new THREE.Group();
    const camber = new THREE.Group();
    const spin = new THREE.Group();
    steer.position.copy(hub).applyAxisAngle(THREE.Object3D.DEFAULT_UP, -angle);
    steer.add(camber);
    camber.add(spin);
    for (const part of side) {
      part.geometry.translate(-hub.x, -hub.y, -hub.z);
      part.geometry.computeBoundingBox();
      part.geometry.computeBoundingSphere();
      const off = (part.geometry.boundingBox ?? box).getCenter(mid);
      const spins = Math.hypot(off.y, off.z) < radius * SPIN_MAX_OFFSET;
      const mesh = new THREE.Mesh(part.geometry, part.material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      (spins ? spin : steer).add(mesh);
    }
    root.add(steer);
    wheels.push({
      steer,
      camber,
      spin,
      radius,
      front: steer.position.z > 0,
      sideSign: steer.position.x >= 0 ? 1 : -1,
      baseX: steer.position.x,
    });
  }
  return wheels;
}

/** Clones the model, separates paint/window materials for live customization, and rebuilds the four wheels. */
function buildCar(source: THREE.Object3D, rotationY: number): CarModel {
  const model = source.clone(true);
  const materialCloneMap = new Map<THREE.Material, THREE.Material>();
  const paintMaterials: THREE.MeshStandardMaterial[] = [];
  const windowMaterials: THREE.MeshStandardMaterial[] = [];
  const clonedMaterials: THREE.Material[] = [];

  const getClonedMat = (orig: THREE.Material): THREE.Material => {
    let cloned = materialCloneMap.get(orig);
    if (!cloned) {
      cloned = orig.clone();
      materialCloneMap.set(orig, cloned);
      clonedMaterials.push(cloned);
    }
    return cloned;
  };

  model.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    const objName = obj.name.toLowerCase();
    const isWindowMesh =
      objName.includes("window") || objName.includes("windshield") || objName === "boot.004_0";

    const origMats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const nextMats = origMats.map((orig) => {
      const material = getClonedMat(orig);
      const matName = material.name.toLowerCase();

      if (material instanceof THREE.MeshPhysicalMaterial && material.transmission > 0) {
        material.transmission = 0;
        material.transparent = true;
        material.opacity = 0.35;
      }
      if (material.transparent) {
        material.depthWrite = false;
      } else if (material instanceof THREE.MeshStandardMaterial) {
        material.envMapIntensity = 1.75;
        if (material instanceof THREE.MeshPhysicalMaterial) {
          material.clearcoat = Math.max(material.clearcoat, 0.72);
          material.clearcoatRoughness = Math.min(material.clearcoatRoughness || 0.25, 0.14);
        }
      }

      if (material instanceof THREE.MeshStandardMaterial) {
        if (matName.includes("paint") && !paintMaterials.includes(material)) {
          paintMaterials.push(material);
        } else if (
          (isWindowMesh || matName === "palettematerial001") &&
          !matName.includes("palettematerial006") &&
          !windowMaterials.includes(material)
        ) {
          material.transparent = true;
          material.depthWrite = false;
          windowMaterials.push(material);
        }
      }

      material.needsUpdate = true;
      return material;
    });

    obj.material = Array.isArray(obj.material) ? nextMats : nextMats[0]!;
  });

  const root = new THREE.Group();
  root.add(model);
  model.rotation.y = rotationY;
  model.updateWorldMatrix(true, true);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  const scale = CAR_LENGTH / Math.max(size.x, size.z, 1e-6);
  model.position.set(-centre.x * scale, -box.min.y * scale, -centre.z * scale);
  model.scale.multiplyScalar(scale);
  root.updateWorldMatrix(true, true);

  const wheels: Wheel[] = [];
  for (const name of AXLE_NODES) {
    const node = model.getObjectByName(name);
    if (node) wheels.push(...buildWheels(node, root));
  }
  return {
    root,
    chassisModel: model,
    baseModelY: model.position.y,
    wheels,
    paintMaterials,
    windowMaterials,
    clonedMaterials,
  };
}

function applyCarCustomization(car: CarModel, custom: CarCustomization, damage: number): void {
  const dmg = Math.min(1, Math.max(0, damage));
  _paintCol.set(custom.paintColor).lerp(_scuffCol, dmg * 0.22);

  for (const mat of car.paintMaterials) {
    mat.color.copy(_paintCol);
    if (custom.paintFinish === "gloss") {
      mat.metalness = 0.24;
      mat.roughness = 0.08 + dmg * 0.34;
      mat.envMapIntensity = 2.0 - dmg * 0.7;
      if (mat instanceof THREE.MeshPhysicalMaterial) {
        mat.clearcoat = 1.0 - dmg * 0.55;
        mat.clearcoatRoughness = 0.04 + dmg * 0.36;
        mat.iridescence = 0;
      }
    } else if (custom.paintFinish === "metallic") {
      mat.metalness = 0.78;
      mat.roughness = 0.18 + dmg * 0.36;
      mat.envMapIntensity = 1.9 - dmg * 0.7;
      if (mat instanceof THREE.MeshPhysicalMaterial) {
        mat.clearcoat = 0.88 - dmg * 0.52;
        mat.clearcoatRoughness = 0.09 + dmg * 0.35;
        mat.iridescence = 0;
      }
    } else if (custom.paintFinish === "matte") {
      mat.metalness = 0.2;
      mat.roughness = 0.68 + dmg * 0.2;
      mat.envMapIntensity = 0.85;
      if (mat instanceof THREE.MeshPhysicalMaterial) {
        mat.clearcoat = 0.04;
        mat.clearcoatRoughness = 0.75;
        mat.iridescence = 0;
      }
    } else {
      // pearl finish
      mat.metalness = 0.54;
      mat.roughness = 0.13 + dmg * 0.34;
      mat.envMapIntensity = 2.15 - dmg * 0.7;
      if (mat instanceof THREE.MeshPhysicalMaterial) {
        mat.clearcoat = 1.0 - dmg * 0.5;
        mat.clearcoatRoughness = 0.06 + dmg * 0.32;
        mat.iridescence = 0.85 * (1 - dmg * 0.6);
        mat.iridescenceIOR = 1.4;
      }
    }
    mat.needsUpdate = true;
  }

  const tint = Math.min(1, Math.max(0, custom.windowTint / 100));
  for (const wMat of car.windowMaterials) {
    const bright = 0.28 * (1 - tint * 0.94);
    wMat.color.setRGB(bright, bright * 1.12, bright * 1.24);
    wMat.opacity = 0.24 + tint * 0.74;
    wMat.roughness = 0.07;
    wMat.metalness = 0.16;
    wMat.needsUpdate = true;
  }

  car.chassisModel.position.y = car.baseModelY + custom.rideHeight;
  const camberRad = (custom.camberDeg * Math.PI) / 180;
  for (const wheel of car.wheels) {
    wheel.camber.rotation.z = wheel.sideSign * camberRad;
    wheel.steer.position.x = wheel.baseX + wheel.sideSign * custom.wheelOffset;
  }
}

/** Updates a pre-allocated triangle-strip BufferGeometry for the glowing 3D GPS route ribbon. */
function updateGpsRibbonGeometry(
  geo: THREE.BufferGeometry,
  route: readonly RoadPoint[],
  carX: number,
  carZ: number,
): number {
  const posAttr = geo.getAttribute("position") as THREE.BufferAttribute;
  const arr = posAttr.array as Float32Array;
  const halfW = 0.58;

  if (route.length < 2) {
    geo.setDrawRange(0, 0);
    return 0;
  }

  // Find nearest segment along route to start drawing cleanly just ahead of the Porsche
  let bestIdx = 0;
  let bestD = Infinity;
  for (let i = 0; i < route.length; i++) {
    const p = route[i]!;
    const d = (p.x - carX) * (p.x - carX) + (p.z - carZ) * (p.z - carZ);
    if (d < bestD) {
      bestD = d;
      bestIdx = i;
    }
  }

  const startIdx = Math.min(bestIdx, route.length - 2);
  const count = Math.min(MAX_GPS_POINTS, route.length - startIdx);
  if (count < 2) {
    geo.setDrawRange(0, 0);
    return 0;
  }

  for (let i = 0; i < count; i++) {
    const curr = i === 0 ? { x: carX, y: route[startIdx]!.y, z: carZ } : route[startIdx + i]!;
    const prev = i === 0 ? curr : route[startIdx + i - 1]!;
    const next = i < count - 1 ? route[startIdx + i + 1]! : curr;

    const dx = next.x - prev.x;
    const dz = next.z - prev.z;
    const len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len;
    const nz = dx / len;

    const y = (ground(curr.x, curr.z) ?? curr.y) + 0.14;
    const vBase = i * 6;
    arr[vBase] = curr.x - nx * halfW;
    arr[vBase + 1] = y;
    arr[vBase + 2] = curr.z - nz * halfW;
    arr[vBase + 3] = curr.x + nx * halfW;
    arr[vBase + 4] = y;
    arr[vBase + 5] = curr.z + nz * halfW;
  }

  posAttr.needsUpdate = true;
  geo.computeBoundingSphere();
  geo.setDrawRange(0, (count - 1) * 6);
  return measureRouteDistance(route.slice(startIdx));
}

const shortestAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const smoothstep = (t: number) => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

export function Player({
  onReady,
  sunPos,
}: {
  onReady: () => void;
  sunPos: [number, number, number];
}) {
  const [selectedCarId, setSelectedCarId] = useState(game.selectedCarId);
  const selectedCar = getCarCatalogEntry(selectedCarId);
  const { scene } = useGLTF(selectedCar.modelUrl);
  const car = useMemo(() => buildCar(scene, selectedCar.rotationY), [scene, selectedCar.rotationY]);

  useEffect(() => subscribeSelectedCar(setSelectedCarId), []);
  const group = useRef<THREE.Group>(null);
  const body = useRef<THREE.Group>(null);
  const carEffectsRef = useRef<THREE.Group>(null);
  const leftBlinkers = useRef<THREE.Group>(null);
  const rightBlinkers = useRef<THREE.Group>(null);
  const gpsBeaconRef = useRef<THREE.Group>(null);

  // Pooled world-space tire smoke & exhaust backfire sparks
  const particles = useMemo(() => {
    const smokeGeo = new THREE.IcosahedronGeometry(0.42, 1);
    const smokeMat = new THREE.MeshStandardMaterial({
      color: "#f8fafc",
      roughness: 1,
      metalness: 0,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const smokeInst = new THREE.InstancedMesh(smokeGeo, smokeMat, MAX_SMOKE);
    smokeInst.frustumCulled = false;

    const exGeo = new THREE.BoxGeometry(0.06, 0.06, 0.34);
    const exMat = new THREE.MeshBasicMaterial({
      color: "#fff7ed",
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    const exInst = new THREE.InstancedMesh(exGeo, exMat, MAX_EXHAUST_SPARKS);
    exInst.frustumCulled = false;

    const exColors = [
      new THREE.Color("#ff7b00"),
      new THREE.Color("#ffd166"),
      new THREE.Color("#60a5fa"),
    ];
    for (let i = 0; i < MAX_SMOKE; i++) smokeInst.setMatrixAt(i, _zeroMat);
    for (let i = 0; i < MAX_EXHAUST_SPARKS; i++) {
      exInst.setMatrixAt(i, _zeroMat);
      exInst.setColorAt(i, exColors[i % exColors.length]!);
    }
    smokeInst.instanceMatrix.needsUpdate = true;
    exInst.instanceMatrix.needsUpdate = true;
    if (exInst.instanceColor) exInst.instanceColor.needsUpdate = true;

    const smokePool: SmokePuff[] = Array.from({ length: MAX_SMOKE }, () => ({
      active: false,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      age: 0,
      life: 0.85,
      scale0: 0.5,
    }));
    const exPool: ExSpark[] = Array.from({ length: MAX_EXHAUST_SPARKS }, () => ({
      active: false,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      age: 0,
      life: 0.32,
    }));

    return {
      smokeGeo,
      smokeMat,
      smokeInst,
      smokePool,
      exGeo,
      exMat,
      exInst,
      exPool,
    };
  }, []);

  // Inside-tailpipe blue/orange exhaust burst particles + flush amber LED turn-signal strips
  const carVfx = useMemo(() => {
    const pipeBurstGeo = new THREE.OctahedronGeometry(0.036, 0);
    const pipeBurstMat = new THREE.MeshBasicMaterial({
      color: "#ffffff",
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const pipeBurstInst = new THREE.InstancedMesh(pipeBurstGeo, pipeBurstMat, MAX_PIPE_BURSTS);
    pipeBurstInst.frustumCulled = false;
    pipeBurstInst.visible = false;

    const burstColors = [
      new THREE.Color("#3b82f6"), // electric blue core inside tailpipe
      new THREE.Color("#60a5fa"),
      new THREE.Color("#ff6b00"), // hot orange plasma burst
      new THREE.Color("#ffb703"),
      new THREE.Color("#93c5fd"),
      new THREE.Color("#ff8500"),
    ];
    for (let i = 0; i < MAX_PIPE_BURSTS; i++) {
      pipeBurstInst.setMatrixAt(i, _zeroMat);
      pipeBurstInst.setColorAt(i, burstColors[i % burstColors.length]!);
    }
    pipeBurstInst.instanceMatrix.needsUpdate = true;
    if (pipeBurstInst.instanceColor) pipeBurstInst.instanceColor.needsUpdate = true;

    // Sleek, thin amber LED strips flush with Porsche front bumper corners, mirrors, & taillight edges
    const ledFrontGeo = new THREE.BoxGeometry(0.175, 0.015, 0.014);
    const ledMirrorGeo = new THREE.BoxGeometry(0.012, 0.011, 0.072);
    const ledRearGeo = new THREE.BoxGeometry(0.185, 0.018, 0.015);
    const ledMat = new THREE.MeshStandardMaterial({
      color: "#ffb703",
      emissive: new THREE.Color("#ff8800"),
      emissiveIntensity: 4.2,
      roughness: 0.15,
    });
    const ledHaloMat = new THREE.MeshBasicMaterial({
      color: "#ff9500",
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    return {
      pipeBurstGeo,
      pipeBurstMat,
      pipeBurstInst,
      ledFrontGeo,
      ledMirrorGeo,
      ledRearGeo,
      ledMat,
      ledHaloMat,
    };
  }, []);

  // Pre-allocated 3D GPS glowing road ribbon & destination beacon
  const gpsVfx = useMemo(() => {
    const ribbonGeo = new THREE.BufferGeometry();
    const positions = new Float32Array(MAX_GPS_POINTS * 2 * 3);
    const indices: number[] = [];
    for (let i = 0; i < MAX_GPS_POINTS - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
    ribbonGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    ribbonGeo.setIndex(indices);
    ribbonGeo.setDrawRange(0, 0);

    const ribbonMat = new THREE.MeshBasicMaterial({
      color: "#22d3ee",
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const beaconPillarGeo = new THREE.CylinderGeometry(0.28, 0.65, 22, 16, 1, true);
    beaconPillarGeo.translate(0, 11, 0);
    const beaconPillarMat = new THREE.MeshBasicMaterial({
      color: "#38bdf8",
      transparent: true,
      opacity: 0.36,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const beaconRingGeo = new THREE.RingGeometry(1.7, 2.3, 32);
    beaconRingGeo.rotateX(-Math.PI / 2);
    const beaconRingMat = new THREE.MeshBasicMaterial({
      color: "#67e8f9",
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    });

    return {
      ribbonGeo,
      ribbonMat,
      beaconPillarGeo,
      beaconPillarMat,
      beaconRingGeo,
      beaconRingMat,
    };
  }, []);

  useEffect(() => {
    return () => {
      updateEngineAudio(0, 0, 1, false);
      updateTireScreech(0);
      for (const m of car.clonedMaterials) m.dispose();
      particles.smokeGeo.dispose();
      particles.smokeMat.dispose();
      particles.smokeInst.dispose();
      particles.exGeo.dispose();
      particles.exMat.dispose();
      particles.exInst.dispose();
      carVfx.pipeBurstGeo.dispose();
      carVfx.pipeBurstMat.dispose();
      carVfx.pipeBurstInst.dispose();
      carVfx.ledFrontGeo.dispose();
      carVfx.ledMirrorGeo.dispose();
      carVfx.ledRearGeo.dispose();
      carVfx.ledMat.dispose();
      carVfx.ledHaloMat.dispose();
      gpsVfx.ribbonGeo.dispose();
      gpsVfx.ribbonMat.dispose();
      gpsVfx.beaconPillarGeo.dispose();
      gpsVfx.beaconPillarMat.dispose();
      gpsVfx.beaconRingGeo.dispose();
      gpsVfx.beaconRingMat.dispose();
    };
  }, [car, particles, carVfx, gpsVfx]);

  const rig = useRef({
    yaw: 0,
    look: new THREE.Vector3(),
    camPos: new THREE.Vector3(),
    started: false,
    inside: false,
    frames: 0,
    kmh: -1,
    gear: -99,
    rpmPct: -1,
    elapsed: 0,
    shakeTrauma: 0,
    suspY: 0,
    suspYVel: 0,
    suspPitch: 0,
    suspPitchVel: 0,
    suspRoll: 0,
    suspRollVel: 0,
    flameTimer: 0,
    smokeCooldown: 0,
    smokeCursor: 0,
    exCursor: 0,
    blinkerTimer: 0,
    blinkerOn: false,
    lastSkillActive: false,
    lastSkillScore: -1,
    lastSkillLabel: "",
    lastSkillMult: -1,
    lastBanked: -1,
    lastCustomSig: "",
    lastGpsVersion: -1,
    gpsRefreshTimer: 0,
    lastGpsDistText: "",
    enterFromX: 0,
    enterFromY: 0,
    enterFromZ: 0,
    enterFromYaw: 0,
    enterCamPos: new THREE.Vector3(),
    enterLook: new THREE.Vector3(),
    exitSoundPlayed: false,
  });
  const desired = useMemo(() => new THREE.Vector3(), []);
  const target = useMemo(() => new THREE.Vector3(), []);
  const gaze = useMemo(
    () => ({ euler: new THREE.Euler(0, 0, 0, "YXZ"), quat: new THREE.Quaternion() }),
    [],
  );

  useFrame((state, delta) => {
    const s = game.car;
    const g = group.current;
    if (!s || !g) return;
    const dt = Math.min(delta, 0.05);
    const r = rig.current;
    r.elapsed += dt;

    // 1. Live Customization + Damage Material Sync (runs only when modified)
    const c = game.custom;
    const dmgBucket = Math.round(game.damage * 20);
    const sig = `${selectedCarId}|${c.paintColor}|${c.paintFinish}|${c.windowTint}|${c.rideHeight.toFixed(3)}|${c.camberDeg.toFixed(1)}|${c.wheelOffset.toFixed(3)}|${dmgBucket}`;
    if (sig !== r.lastCustomSig) {
      r.lastCustomSig = sig;
      applyCarCustomization(car, c, game.damage);
      if (carEffectsRef.current) carEffectsRef.current.position.y = c.rideHeight;
    }

    if (game.keys.has("KeyR")) {
      game.keys.delete("KeyR");
      resetCar();
      r.started = false;
      r.shakeTrauma = 0;
      r.suspY = r.suspYVel = 0;
      r.suspPitch = r.suspPitchVel = 0;
      r.suspRoll = r.suspRollVel = 0;
      r.flameTimer = 0;
      updateEngineAudio(0, 0, 1, false);
      updateTireScreech(0);
      return;
    }

    const gState = game.garage;
    const gSpec = gState.spec;
    const camera = state.camera as THREE.PerspectiveCamera;
    let events: ReturnType<typeof stepCar> = [];

    // 2. Garage Choreography vs Normal Driving Simulation
    if (gState.mode === "driving") {
      gState.triggerCooldown = Math.max(0, gState.triggerCooldown - dt);
      game.stepGarageDoor?.(0, dt);

      const input = readInput(game.keys, game.touch);
      events = stepCar(s, input, dt, ground, game.colliders, {
        engineLevel: c.engineLevel,
        brakeLevel: c.brakeLevel,
      });
      game.stepDynamics?.(dt, events);
      updateEngineAudio(s.rpm, input.throttle, s.gear, true);

      if (s.y < -60) {
        resetCar();
        r.started = false;
        r.shakeTrauma = 0;
        updateEngineAudio(0, 0, 1, false);
        updateTireScreech(0);
        return;
      }

      // Check drive-in trigger pad outside the garage door
      if (
        gSpec &&
        gState.triggerCooldown <= 0 &&
        Math.hypot(s.x - gSpec.triggerX, s.z - gSpec.triggerZ) < gSpec.triggerRadius
      ) {
        game.keys.clear();
        game.touch.gas = false;
        game.touch.brake = false;
        game.touch.handbrake = false;
        game.touch.steer = 0;
        game.touch.steerLeft = false;
        game.touch.steerRight = false;
        game.blinker = "none";
        updateTireScreech(0);
        r.flameTimer = 0;
        r.enterFromX = s.x;
        r.enterFromY = s.y;
        r.enterFromZ = s.z;
        r.enterFromYaw = s.yaw;
        r.enterCamPos.copy(camera.position);
        r.enterLook.copy(r.look);
        r.exitSoundPlayed = false;
        setGarageMode("entering");
        playGarageDoorSound(true);
      }
    } else if (gState.mode === "entering" && gSpec) {
      gState.animT += dt;
      game.stepGarageDoor?.(1, dt);
      updateEngineAudio(0, 0, 1, false);
      updateTireScreech(0);

      const u = smoothstep((gState.animT - 0.25) / 1.75);
      const inYaw = Math.atan2(gSpec.inX, gSpec.inZ);
      const bayY = ground(gSpec.bayX, gSpec.bayZ) ?? gSpec.baseY + 0.1;
      const prevX = s.x;
      const prevZ = s.z;

      s.x = r.enterFromX + (gSpec.bayX - r.enterFromX) * u;
      s.z = r.enterFromZ + (gSpec.bayZ - r.enterFromZ) * u;
      s.y = r.enterFromY + (bayY - r.enterFromY) * u;
      s.yaw = r.enterFromYaw + shortestAngle(inYaw - r.enterFromYaw) * smoothstep(u * 1.25);
      s.pitch = 0;
      s.roll = 0;
      s.steer = shortestAngle(inYaw - s.yaw) * 0.6;
      s.vx = s.vz = s.speed = 0;
      s.travel += Math.hypot(s.x - prevX, s.z - prevZ);
      r.suspY *= Math.exp(-8 * dt);
      r.suspPitch *= Math.exp(-8 * dt);
      r.suspRoll *= Math.exp(-8 * dt);

      // Smooth GTA camera glide into interior 3/4 establishing angle
      const camTargetX = gSpec.bayX - gSpec.inX * 3.5 + gSpec.tx * 2.9;
      const camTargetY = bayY + 1.55;
      const camTargetZ = gSpec.bayZ - gSpec.inZ * 3.5 + gSpec.tz * 2.9;
      const camU = smoothstep(gState.animT / 2.05);
      camera.position.set(
        r.enterCamPos.x + (camTargetX - r.enterCamPos.x) * camU,
        r.enterCamPos.y + (camTargetY - r.enterCamPos.y) * camU,
        r.enterCamPos.z + (camTargetZ - r.enterCamPos.z) * camU,
      );
      _vA.set(
        r.enterLook.x + (s.x - r.enterLook.x) * camU,
        r.enterLook.y + (bayY + 0.72 - r.enterLook.y) * camU,
        r.enterLook.z + (s.z - r.enterLook.z) * camU,
      );
      camera.lookAt(_vA);

      if (gState.animT >= 2.15) {
        gState.orbitYaw = Math.atan2(camera.position.x - s.x, camera.position.z - s.z);
        gState.orbitPitch = 0.21;
        gState.orbitDist = 4.65;
        setGarageMode("customizing");
      }
    } else if (
      gSpec &&
      (gState.mode === "showroom" || gState.mode === "choosing" || gState.mode === "customizing")
    ) {
      game.stepGarageDoor?.(0, dt);
      updateTireScreech(0);
      updateEngineAudio(0, 0, 1, false);
      const bayY = ground(gSpec.bayX, gSpec.bayZ) ?? gSpec.baseY + 0.1;
      s.x = gSpec.bayX;
      s.y = bayY;
      s.z = gSpec.bayZ;
      s.yaw = Math.atan2(gSpec.inX, gSpec.inZ);
      s.vx = s.vz = s.speed = s.steer = 0;

      if (gState.mode !== "customizing" && game.view.pointer === -1) {
        gState.orbitYaw += dt * 0.16;
      }
      const flatR = Math.cos(gState.orbitPitch) * gState.orbitDist;
      const cx = s.x + Math.sin(gState.orbitYaw) * flatR;
      const cz = s.z + Math.cos(gState.orbitYaw) * flatR;
      const cy = Math.min(
        bayY + 4.1,
        Math.max(bayY + 0.62, s.y + 0.78 + Math.sin(gState.orbitPitch) * gState.orbitDist),
      );
      const dxBay = cx - gSpec.bayX;
      const dzBay = cz - gSpec.bayZ;
      const bayDist = Math.hypot(dxBay, dzBay);
      const maxShopR = 5.4;
      const clampedX = bayDist > maxShopR ? gSpec.bayX + (dxBay / bayDist) * maxShopR : cx;
      const clampedZ = bayDist > maxShopR ? gSpec.bayZ + (dzBay / bayDist) * maxShopR : cz;

      desired.set(clampedX, cy, clampedZ);
      target.set(s.x, s.y + 0.68, s.z);
      camera.position.lerp(desired, 1 - Math.exp(-12 * dt));
      camera.lookAt(target);
      if (Math.abs(camera.fov - 52) > 0.1) {
        camera.fov = 52;
        camera.updateProjectionMatrix();
      }
    } else if (gState.mode === "exiting" && gSpec) {
      gState.animT += dt;
      if (!r.exitSoundPlayed) {
        r.exitSoundPlayed = true;
        playGarageDoorSound(true);
      }
      game.stepGarageDoor?.(1, dt);
      updateTireScreech(0);

      const u = smoothstep((gState.animT - 0.35) / 1.85);
      const exitX = gSpec.roadX + gSpec.inX * 5.2;
      const exitZ = gSpec.roadZ + gSpec.inZ * 5.2;
      const exitYaw = Math.atan2(gSpec.tx, gSpec.tz);
      const inYaw = Math.atan2(gSpec.inX, gSpec.inZ);
      const prevX = s.x;
      const prevZ = s.z;

      const bayY = ground(gSpec.bayX, gSpec.bayZ) ?? gSpec.baseY + 0.1;
      const roadY = ground(exitX, exitZ) ?? gSpec.baseY + 0.1;
      s.x = gSpec.bayX + (exitX - gSpec.bayX) * u;
      s.z = gSpec.bayZ + (exitZ - gSpec.bayZ) * u;
      s.y = bayY + (roadY - bayY) * u;
      // Back out cleanly through the doorway, then swing onto the highway direction
      s.yaw = inYaw + shortestAngle(exitYaw - inYaw) * smoothstep((u - 0.42) / 0.58);
      s.steer = u > 0.35 && u < 0.95 ? 0.55 : 0;
      s.travel -= Math.hypot(s.x - prevX, s.z - prevZ);

      const fxExit = Math.sin(s.yaw);
      const fzExit = Math.cos(s.yaw);
      desired.set(s.x - fxExit * CAM_DISTANCE, s.y + 2.1, s.z - fzExit * CAM_DISTANCE);
      target.set(s.x + fxExit * 2, s.y + 1.0, s.z + fzExit * 2);
      camera.position.lerp(desired, 1 - Math.exp(-6 * dt));
      camera.lookAt(target);

      if (gState.animT >= 2.25) {
        s.vx = Math.sin(exitYaw) * 6;
        s.vz = Math.cos(exitYaw) * 6;
        s.speed = 6;
        gState.triggerCooldown = 4.5;
        r.yaw = exitYaw;
        r.camPos.copy(camera.position);
        r.look.copy(target);
        r.started = true;
        setGarageMode("driving");
      }
    }

    const fx = Math.sin(s.yaw);
    const fz = Math.cos(s.yaw);
    const rxVec = -fz;
    const rzVec = fx;

    // 3. Apply crash impulses & accumulate subtle cosmetic wear/scuffs
    let hardCrash = false;
    for (const ev of events) {
      if (ev.kind === "pole_break") {
        playPoleBreak(ev.impactSpeed);
        r.shakeTrauma = Math.min(1, r.shakeTrauma + 0.34);
        r.suspPitchVel += 1.45;
        r.suspYVel -= 1.05;
        game.damage = Math.min(1, game.damage + 0.06);
      } else {
        playSolidThud(ev.impactSpeed);
        if (ev.kind === "solid" && ev.impactSpeed > 6) {
          hardCrash = true;
          game.damage = Math.min(1, game.damage + Math.min(0.28, ev.impactSpeed * 0.015));
        }
        r.shakeTrauma = Math.min(1, r.shakeTrauma + Math.min(0.85, ev.impactSpeed / 22));
        const fwdDot = ev.nx * fx + ev.nz * fz;
        const sideDot = ev.nx * fz - ev.nz * fx;
        r.suspPitchVel += -fwdDot * Math.min(1.6, ev.impactSpeed * 0.14);
        r.suspRollVel += -sideDot * Math.min(1.4, ev.impactSpeed * 0.14);
        r.suspYVel -= Math.min(1.7, ev.impactSpeed * 0.11);
      }
    }

    // Automatic gear upshift backfire: crisp 0.15s in-pipe blue/orange bursts + subtle suspension kick
    if (gState.mode === "driving" && s.shiftedUp) {
      r.flameTimer = 0.15;
      r.suspPitchVel -= 0.7;
      r.suspYVel -= 0.09;
      playExhaustBackfire();

      for (const side of [-0.38, 0.38]) {
        const px = s.x + rxVec * side - fx * 1.83;
        const py = s.y + 0.222 + c.rideHeight;
        const pz = s.z + rzVec * side - fz * 1.83;
        for (let i = 0; i < 4; i++) {
          const sp = particles.exPool[r.exCursor]!;
          r.exCursor = (r.exCursor + 1) % MAX_EXHAUST_SPARKS;
          sp.active = true;
          sp.x = px + (Math.random() - 0.5) * 0.06;
          sp.y = py + (Math.random() - 0.5) * 0.04;
          sp.z = pz + (Math.random() - 0.5) * 0.06;
          const eject = 6 + Math.random() * 5;
          sp.vx = s.vx - fx * eject + (Math.random() - 0.5) * 1.6;
          sp.vy = 0.15 + Math.random() * 1.1;
          sp.vz = s.vz - fz * eject + (Math.random() - 0.5) * 1.6;
          sp.age = 0;
          sp.life = 0.09 + Math.random() * 0.07;
        }
      }
    }

    if (r.flameTimer > 0) r.flameTimer = Math.max(0, r.flameTimer - dt);
    const burstActive = r.flameTimer > 0 && gState.mode === "driving";
    carVfx.pipeBurstInst.visible = burstActive;
    if (burstActive) {
      const lifeNorm = r.flameTimer / 0.15;
      const flicker = 0.55 + Math.random() * 0.75;
      for (let i = 0; i < MAX_PIPE_BURSTS; i++) {
        const pipeX = i < MAX_PIPE_BURSTS / 2 ? 0.38 : -0.38;
        const isCore = i % 3 === 0;
        const spreadX = (Math.random() - 0.5) * 0.068;
        const spreadY = (Math.random() - 0.5) * 0.044;
        const depthZ = isCore
          ? -1.812 - Math.random() * 0.036
          : -1.83 - Math.random() * 0.12 * lifeNorm;
        _dummy.position.set(pipeX + spreadX, 0.222 + spreadY, depthZ);
        _dummy.rotation.set(Math.random() * 3.1, Math.random() * 3.1, Math.random() * 3.1);
        const sXY = (isCore ? 0.65 : 0.95) * lifeNorm * flicker * (0.55 + Math.random() * 0.75);
        _dummy.scale.set(sXY, sXY, sXY * (isCore ? 1.5 : 2.3));
        _dummy.updateMatrix();
        carVfx.pipeBurstInst.setMatrixAt(i, _dummy.matrix);
      }
      carVfx.pipeBurstInst.instanceMatrix.needsUpdate = true;
    }

    // Second-order suspension springs
    if (gState.mode === "driving") {
      if (s.bumpImpulse > 0) {
        r.suspYVel -= s.bumpImpulse * 0.38;
        r.suspPitchVel += (Math.random() - 0.5) * s.bumpImpulse * 0.08;
      }

      const targetPitch = Math.max(-0.085, Math.min(0.115, -s.longAccel * 0.0042));
      const targetRoll = -s.steer * Math.min(Math.abs(s.speed) / 26, 1) * 0.075;

      r.suspPitchVel += (135 * (targetPitch - r.suspPitch) - 13.5 * r.suspPitchVel) * dt;
      r.suspPitch = Math.max(-0.16, Math.min(0.18, r.suspPitch + r.suspPitchVel * dt));

      r.suspRollVel += (130 * (targetRoll - r.suspRoll) - 14 * r.suspRollVel) * dt;
      r.suspRoll = Math.max(-0.16, Math.min(0.16, r.suspRoll + r.suspRollVel * dt));

      r.suspYVel += (175 * (0 - r.suspY) - 15.5 * r.suspYVel) * dt;
      r.suspY = Math.max(-0.16, Math.min(0.12, r.suspY + r.suspYVel * dt));
    }

    g.position.set(s.x, s.y, s.z);
    g.rotation.set(-s.pitch, s.yaw, s.roll, "YXZ");
    if (body.current) {
      body.current.position.y = r.suspY;
      body.current.rotation.x = r.suspPitch;
      body.current.rotation.z = r.suspRoll;
    }
    for (const wheel of car.wheels) {
      wheel.spin.rotation.x = s.travel / wheel.radius;
      if (wheel.front) wheel.steer.rotation.y = -s.steer * WHEEL_STEER_ANGLE;
    }

    // Blinkers
    if (game.blinker === "none" || gState.mode !== "driving") {
      r.blinkerTimer = 0;
      if (r.blinkerOn) r.blinkerOn = false;
      if (leftBlinkers.current) leftBlinkers.current.visible = false;
      if (rightBlinkers.current) rightBlinkers.current.visible = false;
    } else {
      r.blinkerTimer -= dt;
      if (r.blinkerTimer <= 0) {
        r.blinkerTimer = 0.38;
        r.blinkerOn = !r.blinkerOn;
        playBlinkerTick(r.blinkerOn);
      }
      if (leftBlinkers.current)
        leftBlinkers.current.visible = game.blinker === "left" && r.blinkerOn;
      if (rightBlinkers.current)
        rightBlinkers.current.visible = game.blinker === "right" && r.blinkerOn;
    }
    if (game.blinkerLeftBtnEl) {
      game.blinkerLeftBtnEl.dataset["lit"] =
        game.blinker === "left" && r.blinkerOn ? "true" : "false";
      game.blinkerLeftBtnEl.dataset["active"] = game.blinker === "left" ? "true" : "false";
    }
    if (game.blinkerRightBtnEl) {
      game.blinkerRightBtnEl.dataset["lit"] =
        game.blinker === "right" && r.blinkerOn ? "true" : "false";
      game.blinkerRightBtnEl.dataset["active"] = game.blinker === "right" ? "true" : "false";
    }

    // White tire smoke & screech
    const driftVol = gState.mode === "driving" && s.grounded ? s.driftAmount : 0;
    updateTireScreech(driftVol);
    if (driftVol > 0.14) {
      r.smokeCooldown -= dt;
      if (r.smokeCooldown <= 0) {
        r.smokeCooldown = 0.032;
        for (const side of [-0.82, 0.82]) {
          const puff = particles.smokePool[r.smokeCursor]!;
          r.smokeCursor = (r.smokeCursor + 1) % MAX_SMOKE;
          puff.active = true;
          puff.x = s.x + rxVec * side - fx * 1.38 + (Math.random() - 0.5) * 0.22;
          puff.y = s.y + 0.18;
          puff.z = s.z + rzVec * side - fz * 1.38 + (Math.random() - 0.5) * 0.22;
          puff.vx = s.vx * 0.18 + (Math.random() - 0.5) * 1.4;
          puff.vy = 0.75 + Math.random() * 1.1 * driftVol;
          puff.vz = s.vz * 0.18 + (Math.random() - 0.5) * 1.4;
          puff.age = 0;
          puff.life = 0.7 + Math.random() * 0.35;
          puff.scale0 = 0.45 + driftVol * 0.55;
        }
      }
    }

    // Step smoke & exhaust sparks
    let smokeDirty = false;
    for (let i = 0; i < MAX_SMOKE; i++) {
      const p = particles.smokePool[i]!;
      if (!p.active) continue;
      smokeDirty = true;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        particles.smokeInst.setMatrixAt(i, _zeroMat);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vx *= Math.exp(-2.2 * dt);
      p.vz *= Math.exp(-2.2 * dt);
      const t = p.age / p.life;
      const sc = p.scale0 * (0.7 + t * 2.1) * Math.sin((1 - t) * Math.PI * 0.5 + 0.15);
      _dummy.position.set(p.x, p.y, p.z);
      _dummy.rotation.set(t * 1.2, t * 2.1, 0);
      _dummy.scale.setScalar(Math.max(0.05, sc));
      _dummy.updateMatrix();
      particles.smokeInst.setMatrixAt(i, _dummy.matrix);
    }
    if (smokeDirty) particles.smokeInst.instanceMatrix.needsUpdate = true;

    let exDirty = false;
    for (let i = 0; i < MAX_EXHAUST_SPARKS; i++) {
      const sp = particles.exPool[i]!;
      if (!sp.active) continue;
      exDirty = true;
      sp.age += dt;
      if (sp.age >= sp.life) {
        sp.active = false;
        particles.exInst.setMatrixAt(i, _zeroMat);
        continue;
      }
      sp.vy -= 14 * dt;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.z += sp.vz * dt;
      const tLeft = 1 - sp.age / sp.life;
      _dummy.position.set(sp.x, sp.y, sp.z);
      _vA.set(sp.vx, sp.vy, sp.vz);
      if (_vA.lengthSq() > 0.01) {
        _vA.normalize();
        _dummy.quaternion.setFromUnitVectors(_zAxis, _vA);
      }
      _dummy.scale.set(tLeft, tLeft, tLeft * 1.4);
      _dummy.updateMatrix();
      particles.exInst.setMatrixAt(i, _dummy.matrix);
    }
    if (exDirty) particles.exInst.instanceMatrix.needsUpdate = true;

    // 4. Driving Camera (runs only during "driving" mode)
    r.shakeTrauma = Math.max(0, r.shakeTrauma - 2.3 * dt);
    const shakeSq = r.shakeTrauma * r.shakeTrauma;
    const shakeX = shakeSq * Math.sin(r.elapsed * 47.0);
    const shakeY = shakeSq * Math.cos(r.elapsed * 59.0);

    if (gState.mode === "driving") {
      const view = game.view;
      if (r.inside !== view.inside) {
        r.inside = view.inside;
        r.started = false;
        camera.near = view.inside ? INSIDE_NEAR : OUTSIDE_NEAR;
        camera.updateProjectionMatrix();
      }
      if (view.pointer === -1) {
        view.idle += dt;
        if (view.idle > VIEW_RETURN_DELAY && Math.abs(s.speed) > VIEW_RETURN_SPEED) {
          const keep = Math.exp(-VIEW_RETURN_RATE * dt);
          view.yaw *= keep;
          view.pitch *= keep;
        }
      }
      if (!r.started) r.yaw = s.yaw;
      r.yaw += shortestAngle(s.yaw - r.yaw) * (1 - Math.exp(-CAM_YAW_RATE * dt));

      if (view.inside) {
        g.updateMatrixWorld();
        camera.position.copy(SEAT).applyMatrix4(g.matrixWorld);
        gaze.euler.set(view.pitch, Math.PI - view.yaw, 0);
        camera.quaternion.copy(g.quaternion).multiply(gaze.quat.setFromEuler(gaze.euler));
        if (shakeSq > 0.0005) {
          camera.translateX(shakeX * 0.06);
          camera.translateY(shakeY * 0.05);
        }
        r.started = true;
      } else {
        const around = r.yaw + view.yaw;
        const elevation = CAM_ELEVATION + view.pitch;
        const flat = Math.cos(elevation) * CAM_RADIUS;
        desired.set(
          s.x - Math.sin(around) * flat,
          s.y + CAM_PIVOT_HEIGHT + Math.sin(elevation) * CAM_RADIUS,
          s.z - Math.cos(around) * flat,
        );
        const ahead = CAM_LOOK_AHEAD * Math.max(0, Math.cos(view.yaw));
        target.set(s.x + fx * ahead, s.y + CAM_PIVOT_HEIGHT, s.z + fz * ahead);
        if (!r.started) {
          r.camPos.copy(desired);
          r.look.copy(target);
          r.started = true;
        } else {
          r.camPos.lerp(desired, 1 - Math.exp(-CAM_POS_RATE * dt));
          r.look.lerp(target, 1 - Math.exp(-CAM_LOOK_RATE * dt));
        }
        const floor = ground(r.camPos.x, r.camPos.z);
        if (floor !== null && r.camPos.y < floor + CAM_MIN_CLEARANCE) {
          r.camPos.y = floor + CAM_MIN_CLEARANCE;
        }
        camera.position.copy(r.camPos);
        camera.lookAt(r.look);
        if (shakeSq > 0.0005) {
          camera.translateX(shakeX * 0.22);
          camera.translateY(shakeY * 0.18);
        }
      }
      const fov = (view.inside ? INSIDE_FOV : BASE_FOV) + Math.abs(s.speed) * SPEED_FOV;
      if (Math.abs(camera.fov - fov) > 0.05) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
    }

    // 5. Update 3D Glowing GPS Route Ribbon & Destination Beacon
    const gps = game.gps;
    if (gps.target && gState.mode === "driving") {
      const distToGoal = Math.hypot(s.x - gps.target.x, s.z - gps.target.z);
      if (distToGoal < 12) {
        clearGpsWaypoint();
      } else {
        r.gpsRefreshTimer -= dt;
        if (gps.version !== r.lastGpsVersion || r.gpsRefreshTimer <= 0) {
          if (gps.version !== r.lastGpsVersion) {
            r.lastGpsVersion = gps.version;
          } else if (game.roadGraph) {
            gps.route = computeGpsRoute(game.roadGraph, s.x, s.z, gps.target.x, gps.target.z);
          }
          r.gpsRefreshTimer = 0.28;
          const remDist = updateGpsRibbonGeometry(gpsVfx.ribbonGeo, gps.route, s.x, s.z);
          const displayDist = remDist > 10 ? remDist : distToGoal;
          const distStr =
            displayDist >= 1000
              ? `${(displayDist / 1000).toFixed(1)} km`
              : `${Math.round(displayDist)} m`;
          if (distStr !== r.lastGpsDistText && game.gpsDistEl) {
            r.lastGpsDistText = distStr;
            game.gpsDistEl.textContent = distStr;
          }
        }
        if (gpsBeaconRef.current) {
          gpsBeaconRef.current.visible = true;
          const by = ground(gps.target.x, gps.target.z) ?? 0.8;
          gpsBeaconRef.current.position.set(gps.target.x, by + 0.06, gps.target.z);
          const pulse = 0.9 + Math.sin(r.elapsed * 4.5) * 0.15;
          gpsBeaconRef.current.scale.set(pulse, 1, pulse);
        }
      }
    } else {
      if (r.lastGpsVersion !== gps.version) {
        r.lastGpsVersion = gps.version;
        gpsVfx.ribbonGeo.setDrawRange(0, 0);
        r.lastGpsDistText = "";
        if (game.gpsDistEl) game.gpsDistEl.textContent = "";
      }
      if (gpsBeaconRef.current) gpsBeaconRef.current.visible = false;
    }

    // Track golden-hour directional shadow frustum cleanly around the Porsche
    _sunUnit.set(sunPos[0], sunPos[1], sunPos[2]).normalize();
    if (game.sunLight) {
      game.sunLight.position.set(
        s.x + _sunUnit.x * 165,
        s.y + _sunUnit.y * 165,
        s.z + _sunUnit.z * 165,
      );
      game.sunLight.target.position.set(s.x, s.y, s.z);
      game.sunLight.target.updateMatrixWorld();
    }

    // Screen-space golden-hour sun lens flare (disabled inside the garage workshop)
    if (game.lensFlareEl) {
      if (gState.mode !== "driving") {
        game.lensFlareEl.style.opacity = "0";
        if (game.lensGhostsEl) game.lensGhostsEl.style.opacity = "0";
      } else {
        _sunProbe.copy(camera.position).addScaledVector(_sunUnit, 2200);
        _sunProbe.project(camera);
        camera.getWorldDirection(_camFwd);
        const sunDot = _camFwd.dot(_sunUnit);
        if (
          sunDot > 0.56 &&
          _sunProbe.z < 1 &&
          Math.abs(_sunProbe.x) < 1.25 &&
          Math.abs(_sunProbe.y) < 1.25
        ) {
          const sxPct = (_sunProbe.x * 0.5 + 0.5) * 100;
          const syPct = (-_sunProbe.y * 0.5 + 0.5) * 100;
          const edgeFade = Math.max(
            0,
            1 - Math.hypot(_sunProbe.x * 0.72, _sunProbe.y * 0.72) * 0.6,
          );
          const flareAlpha = Math.pow((sunDot - 0.56) / 0.44, 1.3) * edgeFade * 0.88;
          game.lensFlareEl.style.opacity = flareAlpha.toFixed(3);
          game.lensFlareEl.style.left = `${sxPct.toFixed(2)}%`;
          game.lensFlareEl.style.top = `${syPct.toFixed(2)}%`;
          if (game.lensGhostsEl) {
            game.lensGhostsEl.style.opacity = (flareAlpha * 0.85).toFixed(3);
            game.lensGhostsEl.style.left = `${(50 + (50 - sxPct) * 0.75).toFixed(2)}%`;
            game.lensGhostsEl.style.top = `${(50 + (50 - syPct) * 0.75).toFixed(2)}%`;
          }
        } else {
          game.lensFlareEl.style.opacity = "0";
          if (game.lensGhostsEl) game.lensGhostsEl.style.opacity = "0";
        }
      }
    }

    // Update speedometer, gear indicator, and RPM bar
    const kmh = Math.round(Math.abs(s.speed) * 3.6);
    if (kmh !== r.kmh && game.speedEl) {
      r.kmh = kmh;
      game.speedEl.textContent = String(kmh);
    }
    if (s.gear !== r.gear && game.gearEl) {
      r.gear = s.gear;
      game.gearEl.textContent = s.gear === -1 ? "R" : String(s.gear);
      game.gearEl.dataset["reverse"] = s.gear === -1 ? "true" : "false";
    }
    const rpmPct = Math.round(((s.rpm - 900) / (7800 - 900)) * 100);
    if (Math.abs(rpmPct - r.rpmPct) >= 1 && game.rpmBarEl) {
      r.rpmPct = rpmPct;
      const clamped = Math.max(4, Math.min(100, rpmPct));
      game.rpmBarEl.style.width = `${clamped}%`;
      game.rpmBarEl.dataset["redline"] = s.rpm >= 6750 ? "true" : "false";
    }

    // Forza-style Skill Score chain evaluation
    const sk = game.skill;
    for (const [k, cd] of sk.nearMissCooldowns) {
      if (cd - dt <= 0) sk.nearMissCooldowns.delete(k);
      else sk.nearMissCooldowns.set(k, cd - dt);
    }

    if (gState.mode === "driving") {
      if (hardCrash && sk.activeScore > 0) {
        sk.activeScore = 0;
        sk.mult = 1;
        sk.timer = 0;
        sk.label = "";
      } else {
        for (const ev of events) {
          if (ev.kind === "pole_break") {
            sk.activeScore += 250;
            sk.mult = Math.min(5, sk.mult + 0.5);
            sk.label = "WRECKAGE!";
            sk.timer = 3.8;
          }
        }

        if (!s.grounded) {
          sk.airTime += dt;
          if (sk.airTime > 0.35) {
            sk.activeScore += 280 * dt;
            sk.label = "AIRBORNE!";
            sk.timer = 3.6;
          }
        } else {
          sk.airTime = 0;
        }

        if (s.driftAmount > 0.22 && Math.abs(s.speed) > 6.5) {
          sk.activeScore += 210 * s.driftAmount * dt;
          sk.label = "DRIFT!";
          sk.timer = 3.6;
        } else if (kmh >= 132) {
          sk.activeScore += 120 * dt;
          if (sk.timer <= 0 || sk.label === "GREAT SPEED!") sk.label = "GREAT SPEED!";
          sk.timer = 3.6;
        }

        if (game.colliders) {
          const nm = checkNearMiss(s, game.colliders);
          if (nm && !sk.nearMissCooldowns.has(nm.key)) {
            sk.nearMissCooldowns.set(nm.key, 4.0);
            sk.activeScore += 150;
            sk.mult = Math.min(5, sk.mult + 0.25);
            sk.label = "NEAR MISS!";
            sk.timer = 3.8;
          }
        }

        if (sk.timer > 0) {
          sk.timer -= dt;
          if (sk.timer <= 0 && sk.activeScore > 0) {
            sk.banked += Math.round(sk.activeScore * sk.mult);
            sk.activeScore = 0;
            sk.mult = 1;
            sk.timer = 0;
            sk.label = "";
          }
        }
      }
    }

    const active = sk.activeScore >= 10 && gState.mode === "driving";
    const roundedScore = Math.round(sk.activeScore);
    const roundedMult = Math.round(sk.mult * 10) / 10;

    if (game.skillBannerEl && active !== r.lastSkillActive) {
      r.lastSkillActive = active;
      game.skillBannerEl.dataset["visible"] = active ? "true" : "false";
    }
    if (active) {
      if (sk.label !== r.lastSkillLabel && game.skillLabelEl) {
        r.lastSkillLabel = sk.label;
        game.skillLabelEl.textContent = sk.label;
      }
      if (roundedScore !== r.lastSkillScore && game.skillPointsEl) {
        r.lastSkillScore = roundedScore;
        game.skillPointsEl.textContent = `+${roundedScore.toLocaleString()}`;
      }
      if (roundedMult !== r.lastSkillMult && game.skillMultEl) {
        r.lastSkillMult = roundedMult;
        game.skillMultEl.textContent = `×${roundedMult.toFixed(1)}`;
      }
    }
    if (sk.banked !== r.lastBanked && game.skillBankEl) {
      r.lastBanked = sk.banked;
      game.skillBankEl.textContent = sk.banked.toLocaleString();
    }

    r.frames++;
    if (r.frames === 2) onReady();
  });

  return (
    <>
      <group ref={group}>
        <group ref={body}>
          <primitive object={car.root} />

          {/* Car-body synced effects (follows custom ride height, pitch, and roll) */}
          <group ref={carEffectsRef}>
            {/* Rapid flickering blue/orange bursts inside twin tailpipes */}
            <primitive object={carVfx.pipeBurstInst} />

            {/* Left corner flush amber LED turn signals: front bumper, mirror, & rear taillight */}
            <group ref={leftBlinkers} visible={false}>
              <group position={[0.54, 0.388, 1.82]} rotation={[0, 0.563, 0]}>
                <mesh geometry={carVfx.ledFrontGeo} material={carVfx.ledMat} />
                <mesh
                  scale={[1.14, 1.45, 1.35]}
                  geometry={carVfx.ledFrontGeo}
                  material={carVfx.ledHaloMat}
                />
              </group>
              <group position={[0.832, 0.758, 0.272]} rotation={[0, -0.44, 0]}>
                <mesh geometry={carVfx.ledMirrorGeo} material={carVfx.ledMat} />
                <mesh
                  scale={[1.4, 1.5, 1.15]}
                  geometry={carVfx.ledMirrorGeo}
                  material={carVfx.ledHaloMat}
                />
              </group>
              <group position={[0.52, 0.6, -1.71]} rotation={[0, -0.59, 0]}>
                <mesh geometry={carVfx.ledRearGeo} material={carVfx.ledMat} />
                <mesh
                  scale={[1.14, 1.45, 1.35]}
                  geometry={carVfx.ledRearGeo}
                  material={carVfx.ledHaloMat}
                />
              </group>
            </group>

            {/* Right corner flush amber LED turn signals: front bumper, mirror, & rear taillight */}
            <group ref={rightBlinkers} visible={false}>
              <group position={[-0.54, 0.388, 1.82]} rotation={[0, -0.563, 0]}>
                <mesh geometry={carVfx.ledFrontGeo} material={carVfx.ledMat} />
                <mesh
                  scale={[1.14, 1.45, 1.35]}
                  geometry={carVfx.ledFrontGeo}
                  material={carVfx.ledHaloMat}
                />
              </group>
              <group position={[-0.832, 0.758, 0.272]} rotation={[0, 0.44, 0]}>
                <mesh geometry={carVfx.ledMirrorGeo} material={carVfx.ledMat} />
                <mesh
                  scale={[1.4, 1.5, 1.15]}
                  geometry={carVfx.ledMirrorGeo}
                  material={carVfx.ledHaloMat}
                />
              </group>
              <group position={[-0.52, 0.6, -1.71]} rotation={[0, 0.59, 0]}>
                <mesh geometry={carVfx.ledRearGeo} material={carVfx.ledMat} />
                <mesh
                  scale={[1.14, 1.45, 1.35]}
                  geometry={carVfx.ledRearGeo}
                  material={carVfx.ledHaloMat}
                />
              </group>
            </group>
          </group>
        </group>
      </group>
      <primitive object={particles.smokeInst} />
      <primitive object={particles.exInst} />
      <mesh geometry={gpsVfx.ribbonGeo} material={gpsVfx.ribbonMat} frustumCulled={false} />
      <group ref={gpsBeaconRef} visible={false}>
        <mesh geometry={gpsVfx.beaconPillarGeo} material={gpsVfx.beaconPillarMat} />
        <mesh geometry={gpsVfx.beaconRingGeo} material={gpsVfx.beaconRingMat} />
      </group>
    </>
  );
}

useGLTF.preload(porscheModel.url);
