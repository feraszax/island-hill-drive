import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import * as THREE from "three";
import porscheModel from "@/assets/models/porsche-911.glb.asset.json";
import { game, ground, readInput, resetCar } from "../store";
import { stepCar } from "../sim/car";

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
/** After a drag ends, the view eases back behind the car once it is moving. */
const VIEW_RETURN_DELAY = 1.5;
const VIEW_RETURN_RATE = 3;
const VIEW_RETURN_SPEED = 2;
// Driver's eyes, in car space (left is +X, forward is +Z).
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

interface Wheel {
  /** Sits on the hub; turns about Y to steer. Holds the brake and the spinning part. */
  steer: THREE.Group;
  /** Rolls about its own X, which is the axle. */
  spin: THREE.Group;
  radius: number;
  front: boolean;
}

interface CarModel {
  root: THREE.Group;
  wheels: Wheel[];
}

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

/**
 * Rebuilds one axle as two separate wheels. The model ships each axle as meshes shared by both
 * sides, with the front wheels turned, so spinning the node as one piece makes them wobble.
 */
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
    // The tyre is the tallest part.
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
    // Turn every part so the axle lies along X, then centre it on the hub.
    const angle = axleAngle(tyre);
    for (const part of side) part.geometry.rotateY(angle);
    tyre.computeBoundingBox();
    const hub = (tyre.boundingBox ?? box).getCenter(new THREE.Vector3());
    const radius = height / 2;

    const steer = new THREE.Group();
    const spin = new THREE.Group();
    steer.position.copy(hub).applyAxisAngle(THREE.Object3D.DEFAULT_UP, -angle);
    steer.add(spin);
    for (const part of side) {
      part.geometry.translate(-hub.x, -hub.y, -hub.z);
      part.geometry.computeBoundingBox();
      part.geometry.computeBoundingSphere();
      const off = (part.geometry.boundingBox ?? box).getCenter(mid);
      const spins = Math.hypot(off.y, off.z) < radius * SPIN_MAX_OFFSET;
      (spins ? spin : steer).add(new THREE.Mesh(part.geometry, part.material));
    }
    root.add(steer);
    wheels.push({ steer, spin, radius, front: steer.position.z > 0 });
  }
  return wheels;
}

/** Clones the model, sits its wheels on y=0 centred on XZ, and rebuilds the four wheels so each can roll and steer. */
function buildCar(source: THREE.Object3D): CarModel {
  const model = source.clone(true);
  model.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const material = obj.material as THREE.Material;
    // Transmission forces a second full render of the scene every frame; plain glass is enough.
    if (material instanceof THREE.MeshPhysicalMaterial && material.transmission > 0) {
      material.transmission = 0;
      material.transparent = true;
      material.opacity = 0.35;
    }
    if (material.transparent) material.depthWrite = false;
  });

  const root = new THREE.Group();
  root.add(model);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  const scale = CAR_LENGTH / Math.max(size.z, 1e-6);
  model.position.set(-centre.x * scale, -box.min.y * scale, -centre.z * scale);
  model.scale.multiplyScalar(scale);
  root.updateWorldMatrix(true, true);

  const wheels: Wheel[] = [];
  for (const name of AXLE_NODES) {
    const node = model.getObjectByName(name);
    if (node) wheels.push(...buildWheels(node, root));
  }
  return { root, wheels };
}

const shortestAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export function Player({ onReady }: { onReady: () => void }) {
  const { scene } = useGLTF(porscheModel.url);
  const car = useMemo(() => buildCar(scene), [scene]);
  const group = useRef<THREE.Group>(null);
  const body = useRef<THREE.Group>(null);
  const rig = useRef({
    yaw: 0,
    look: new THREE.Vector3(),
    started: false,
    inside: false,
    frames: 0,
    kmh: -1,
  });
  const desired = useMemo(() => new THREE.Vector3(), []);
  const target = useMemo(() => new THREE.Vector3(), []);
  const gaze = useMemo(
    () => ({ euler: new THREE.Euler(0, 0, 0, "YXZ"), quat: new THREE.Quaternion() }),
    [],
  );

  // The one stepper: input, simulation, car pose, camera, HUD, in that order.
  useFrame((state, delta) => {
    const s = game.car;
    const g = group.current;
    if (!s || !g) return;
    const dt = Math.min(delta, 0.05);

    if (game.keys.has("KeyR")) {
      game.keys.delete("KeyR");
      resetCar();
      rig.current.started = false;
      return;
    }
    stepCar(s, readInput(game.keys, game.touch), dt, ground);
    // Fell off the world: put the car back.
    if (s.y < -60) {
      resetCar();
      rig.current.started = false;
      return;
    }

    g.position.set(s.x, s.y, s.z);
    g.rotation.set(-s.pitch, s.yaw, s.roll, "YXZ");
    if (body.current) {
      body.current.rotation.z = -s.steer * Math.min(Math.abs(s.speed) / 30, 1) * 0.07;
    }
    for (const wheel of car.wheels) {
      wheel.spin.rotation.x = s.travel / wheel.radius;
      if (wheel.front) wheel.steer.rotation.y = -s.steer * WHEEL_STEER_ANGLE;
    }

    const r = rig.current;
    const view = game.view;
    const camera = state.camera as THREE.PerspectiveCamera;
    if (r.inside !== view.inside) {
      r.inside = view.inside;
      r.started = false;
      camera.near = view.inside ? INSIDE_NEAR : OUTSIDE_NEAR;
      camera.updateProjectionMatrix();
    }
    // Once the drag has ended and the car is moving, ease the view back to straight ahead.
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
      // Driver's seat: the camera rides with the car and the drag turns the driver's head.
      g.updateMatrixWorld();
      camera.position.copy(SEAT).applyMatrix4(g.matrixWorld);
      gaze.euler.set(view.pitch, Math.PI - view.yaw, 0);
      camera.quaternion.copy(g.quaternion).multiply(gaze.quat.setFromEuler(gaze.euler));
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
      // Look ahead of the car only while the camera is behind it.
      const ahead = CAM_LOOK_AHEAD * Math.max(0, Math.cos(view.yaw));
      target.set(
        s.x + Math.sin(s.yaw) * ahead,
        s.y + CAM_PIVOT_HEIGHT,
        s.z + Math.cos(s.yaw) * ahead,
      );
      if (!r.started) {
        camera.position.copy(desired);
        r.look.copy(target);
        r.started = true;
      } else {
        camera.position.lerp(desired, 1 - Math.exp(-CAM_POS_RATE * dt));
        r.look.lerp(target, 1 - Math.exp(-CAM_LOOK_RATE * dt));
      }
      const floor = ground(camera.position.x, camera.position.z);
      if (floor !== null && camera.position.y < floor + CAM_MIN_CLEARANCE) {
        camera.position.y = floor + CAM_MIN_CLEARANCE;
      }
      camera.lookAt(r.look);
    }
    const fov = (view.inside ? INSIDE_FOV : BASE_FOV) + Math.abs(s.speed) * SPEED_FOV;
    if (Math.abs(camera.fov - fov) > 0.05) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }

    const kmh = Math.round(Math.abs(s.speed) * 3.6);
    if (kmh !== r.kmh && game.speedEl) {
      r.kmh = kmh;
      game.speedEl.textContent = String(kmh);
    }

    r.frames++;
    if (r.frames === 2) onReady();
  });

  return (
    <group ref={group}>
      <group ref={body}>
        <primitive object={car.root} />
      </group>
    </group>
  );
}

useGLTF.preload(porscheModel.url);
