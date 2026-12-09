import { useEffect } from "react";
import { useGLTF } from "@react-three/drei";
import * as THREE from "three";
import islandModel from "@/assets/models/island.glb.asset.json";
import { game, resetCar } from "../store";
import { MIN_GROUND_Y } from "../sim/car";
import {
  createHeightField,
  fillHoles,
  rasterizeTriangles,
  sampleHeight,
  type HeightField,
} from "../sim/heightfield";

const CELL = 1;

function buildField(scene: THREE.Object3D): HeightField {
  scene.updateWorldMatrix(true, true);
  const box = new THREE.Box3().setFromObject(scene);
  const field = createHeightField(box.min.x, box.min.z, box.max.x, box.max.z, CELL);
  const v = new THREE.Vector3();
  scene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const geometry = obj.geometry as THREE.BufferGeometry;
    const pos = geometry.getAttribute("position");
    const world = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
      world[i * 3] = v.x;
      world[i * 3 + 1] = v.y;
      world[i * 3 + 2] = v.z;
    }
    rasterizeTriangles(field, world, geometry.index ? geometry.index.array : null);
  });
  fillHoles(field);
  return field;
}

/** Nearest dry, fairly flat spot to the middle of the island. */
function findSpawn(field: HeightField) {
  const cx = field.minX + ((field.nx - 1) * field.cell) / 2;
  const cz = field.minZ + ((field.nz - 1) * field.cell) / 2;
  for (let r = 0; r < 400; r += 4) {
    const steps = Math.max(1, Math.round((2 * Math.PI * r) / 8));
    for (let s = 0; s < steps; s++) {
      const a = (s / steps) * Math.PI * 2;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      const h = sampleHeight(field, x, z);
      const hx = sampleHeight(field, x + 3, z);
      const hz = sampleHeight(field, x, z + 3);
      if (h === null || hx === null || hz === null || h < MIN_GROUND_Y + 2) continue;
      if (Math.abs(hx - h) < 0.4 && Math.abs(hz - h) < 0.4) {
        // Face the middle of the island.
        return { x, z, yaw: Math.atan2(cx - x, cz - z) };
      }
    }
  }
  return { x: cx, z: cz, yaw: 0 };
}

export function Island() {
  const { scene } = useGLTF(islandModel.url);

  useEffect(() => {
    const field = buildField(scene);
    game.field = field;
    game.spawn = findSpawn(field);
    resetCar();
    return () => {
      game.field = null;
      game.car = null;
    };
  }, [scene]);

  return <primitive object={scene} />;
}

useGLTF.preload(islandModel.url);
