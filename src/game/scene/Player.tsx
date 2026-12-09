import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import * as THREE from "three";
import porscheModel from "@/assets/models/porsche-911.glb.asset.json";
import { game, ground, readInput, resetCar } from "../store";
import { stepCar } from "../sim/car";

const CAR_LENGTH = 4.5;
const WHEEL_NODES = ["Cylinder000", "Cylinder001"];

// Chase camera.
const CAM_DISTANCE = 7.5;
const CAM_HEIGHT = 2.6;
const CAM_YAW_RATE = 4;
const CAM_POS_RATE = 10;
const CAM_LOOK_RATE = 12;
const CAM_LOOK_AHEAD = 2.5;
const CAM_MIN_CLEARANCE = 0.9;
const BASE_FOV = 60;
const SPEED_FOV = 0.28;

interface CarModel {
  root: THREE.Group;
  wheels: THREE.Object3D[];
  wheelRadius: number;
}

/** Clones the model, sits its wheels on y=0 centred on XZ, and gives each axle a spin pivot. */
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

  const wheels: THREE.Object3D[] = [];
  let wheelRadius = 0.33;
  for (const name of WHEEL_NODES) {
    const node = model.getObjectByName(name);
    if (!node?.parent) continue;
    const wheelBox = new THREE.Box3().setFromObject(node);
    const pivot = new THREE.Group();
    pivot.position.copy(node.parent.worldToLocal(wheelBox.getCenter(new THREE.Vector3())));
    node.parent.add(pivot);
    pivot.attach(node);
    wheels.push(pivot);
    wheelRadius = (wheelBox.max.y - wheelBox.min.y) / 2;
  }
  return { root, wheels, wheelRadius };
}

const shortestAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export function Player({ onReady }: { onReady: () => void }) {
  const { scene } = useGLTF(porscheModel.url);
  const car = useMemo(() => buildCar(scene), [scene]);
  const group = useRef<THREE.Group>(null);
  const body = useRef<THREE.Group>(null);
  const rig = useRef({ yaw: 0, look: new THREE.Vector3(), started: false, frames: 0, kmh: -1 });
  const desired = useMemo(() => new THREE.Vector3(), []);
  const target = useMemo(() => new THREE.Vector3(), []);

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
      body.current.rotation.z = -s.steer * Math.min(Math.abs(s.speed) / 30, 1) * 0.045;
    }
    for (const wheel of car.wheels) wheel.rotation.x = s.travel / car.wheelRadius;

    const r = rig.current;
    const camera = state.camera as THREE.PerspectiveCamera;
    if (!r.started) r.yaw = s.yaw;
    r.yaw += shortestAngle(s.yaw - r.yaw) * (1 - Math.exp(-CAM_YAW_RATE * dt));
    desired.set(
      s.x - Math.sin(r.yaw) * CAM_DISTANCE,
      s.y + CAM_HEIGHT,
      s.z - Math.cos(r.yaw) * CAM_DISTANCE,
    );
    target.set(
      s.x + Math.sin(s.yaw) * CAM_LOOK_AHEAD,
      s.y + 1.1,
      s.z + Math.cos(s.yaw) * CAM_LOOK_AHEAD,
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
    const fov = BASE_FOV + Math.abs(s.speed) * SPEED_FOV;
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
