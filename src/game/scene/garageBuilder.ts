import * as THREE from "three";
import { addSolidSegment, type WorldColliders } from "../sim/colliders";
import type { GarageSpec } from "../sim/highway";
import type { CityColliderPart } from "./cityBuilder";
import type { CityTextureSet } from "./cityTextures";

export interface BuiltGarage {
  group: THREE.Group;
  groundParts: CityColliderPart[];
  stepDoor: (targetOpen: number, dt: number) => void;
  getDoorOpen: () => number;
  dispose: () => void;
}

const SHOP_W = 15.4;
const SHOP_D = 13.2;
const WALL_H = 5.4;
const DOOR_W = 6.4;
const DOOR_H = 3.84;
const PANEL_H = DOOR_H / 4;
const DOOR_Z = SHOP_D * 0.5 - 0.1; // +6.5

export function buildGarage(
  spec: GarageSpec,
  roadMaxY: number,
  textures: CityTextureSet,
  colliders: WorldColliders,
): BuiltGarage {
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const floorY = spec.baseY + roadMaxY + 0.02;
  const group = new THREE.Group();
  group.position.set(spec.bayX, floorY, spec.bayZ);
  group.rotation.y = spec.doorYaw;

  const sinY = Math.sin(spec.doorYaw);
  const cosY = Math.cos(spec.doorYaw);
  const toWorldXZ = (lx: number, lz: number): [number, number] => [
    spec.bayX + lx * cosY + lz * sinY,
    spec.bayZ - lx * sinY + lz * cosY,
  ];

  const groundParts: CityColliderPart[] = [];
  const addDrivableLocalQuad = (x0: number, z0: number, x1: number, z1: number, yLocal: number) => {
    const [wx00, wz00] = toWorldXZ(x0, z0);
    const [wx01, wz01] = toWorldXZ(x0, z1);
    const [wx10, wz10] = toWorldXZ(x1, z0);
    const [wx11, wz11] = toWorldXZ(x1, z1);
    const wy = floorY + yLocal;
    groundParts.push({
      positions: [wx00, wy, wz00, wx01, wy, wz01, wx10, wy, wz10, wx11, wy, wz11],
      indices: [0, 1, 2, 1, 3, 2],
    });
  };

  // 1. Concrete Foundation Plinth & Seamless Apron Connecting Highway Shoulder to Garage Floor
  const foundationMat = trackMat(
    new THREE.MeshStandardMaterial({ color: "#4b5054", roughness: 0.92, metalness: 0.04 }),
  );
  const plinthGeo = trackGeo(new THREE.BoxGeometry(SHOP_W + 1.2, 3.0, SHOP_D + 10.6));
  plinthGeo.translate(0, -1.52, 4.7);
  const plinthMesh = new THREE.Mesh(plinthGeo, foundationMat);
  plinthMesh.receiveShadow = true;
  group.add(plinthMesh);

  // Stained Concrete Interior Shop Floor
  const floorGeo = trackGeo(new THREE.PlaneGeometry(SHOP_W, SHOP_D));
  floorGeo.rotateX(-Math.PI / 2);
  const floorMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.garageFloor,
      roughness: 0.72,
      metalness: 0.08,
    }),
  );
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.position.set(0, 0.01, 0);
  floorMesh.receiveShadow = true;
  group.add(floorMesh);

  // Paved Concrete Forecourt Apron connecting Highway right shoulder (lz = +15.8) to Door (lz = +6.5)
  const apronGeo = trackGeo(new THREE.PlaneGeometry(SHOP_W + 1.2, 9.6));
  apronGeo.rotateX(-Math.PI / 2);
  const apronMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#6b7278",
      roughnessMap: textures.asphaltRoughness,
      roughness: 0.84,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );
  const apronMesh = new THREE.Mesh(apronGeo, apronMat);
  apronMesh.position.set(0, 0.006, 11.3);
  apronMesh.receiveShadow = true;
  group.add(apronMesh);

  // Add seamless drivable ground collision triangles covering apron + entire bay
  addDrivableLocalQuad(-SHOP_W * 0.5 - 0.6, -SHOP_D * 0.5, SHOP_W * 0.5 + 0.6, 16.4, 0.01);

  // 2. Glowing Green/Yellow Trigger Zone Outside the Garage Door (centered at spec.triggerX/Z -> lz = +9.6)
  const triggerZ = 9.6;
  const triggerRingGeo = trackGeo(new THREE.RingGeometry(2.35, 2.95, 36));
  triggerRingGeo.rotateX(-Math.PI / 2);
  const triggerRingMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: "#4ade80",
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
    }),
  );
  const triggerRing = new THREE.Mesh(triggerRingGeo, triggerRingMat);
  triggerRing.position.set(0, 0.032, triggerZ);
  group.add(triggerRing);

  const triggerInnerGeo = trackGeo(new THREE.CircleGeometry(2.32, 36));
  triggerInnerGeo.rotateX(-Math.PI / 2);
  const triggerInnerMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: "#facc15",
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  const triggerInner = new THREE.Mesh(triggerInnerGeo, triggerInnerMat);
  triggerInner.position.set(0, 0.028, triggerZ);
  group.add(triggerInner);

  // Outer dashed yellow/green warning chevron border around pad
  const padFrameGeo = trackGeo(new THREE.RingGeometry(3.25, 3.45, 4));
  padFrameGeo.rotateZ(Math.PI / 4);
  padFrameGeo.rotateX(-Math.PI / 2);
  const padFrameMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: "#fde047",
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
    }),
  );
  const padFrame = new THREE.Mesh(padFrameGeo, padFrameMat);
  padFrame.position.set(0, 0.03, triggerZ);
  group.add(padFrame);

  // 3. Auto Shop Walls, Roof, Trusses, and Exterior Signboard
  const wallMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.garageWall,
      roughness: 0.85,
      metalness: 0.14,
    }),
  );
  const steelMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#1f2429",
      roughness: 0.45,
      metalness: 0.72,
    }),
  );
  const ceilingMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#3c4146",
      roughness: 0.78,
      metalness: 0.28,
    }),
  );

  const addBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    castShadow = true,
  ) => {
    const geo = trackGeo(new THREE.BoxGeometry(w, h, d));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };

  // Back, Left, Right exterior walls
  addBox(SHOP_W, WALL_H, 0.35, 0, WALL_H * 0.5, -SHOP_D * 0.5, wallMat);
  addBox(0.35, WALL_H, SHOP_D, -SHOP_W * 0.5, WALL_H * 0.5, 0, wallMat);
  addBox(0.35, WALL_H, SHOP_D, SHOP_W * 0.5, WALL_H * 0.5, 0, wallMat);

  // Front wall piers + lintel framing the 6.4 m x 3.84 m bay opening
  const sidePierW = (SHOP_W - DOOR_W) * 0.5;
  addBox(sidePierW, WALL_H, 0.38, -SHOP_W * 0.5 + sidePierW * 0.5, WALL_H * 0.5, DOOR_Z, wallMat);
  addBox(sidePierW, WALL_H, 0.38, SHOP_W * 0.5 - sidePierW * 0.5, WALL_H * 0.5, DOOR_Z, wallMat);
  addBox(DOOR_W, WALL_H - DOOR_H, 0.38, 0, DOOR_H + (WALL_H - DOOR_H) * 0.5, DOOR_Z, wallMat);

  // Corrugated Roof Deck & Fascia Trim
  addBox(SHOP_W + 0.8, 0.28, SHOP_D + 0.8, 0, WALL_H + 0.12, 0, ceilingMat);
  addBox(SHOP_W + 0.9, 0.42, 0.32, 0, WALL_H + 0.15, DOOR_Z + 0.3, steelMat);

  // Exterior "CUSTOM GARAGE" Fascia Signboard above the door
  const signGeo = trackGeo(new THREE.PlaneGeometry(7.2, 1.35));
  const signMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.garageSign,
      emissiveMap: textures.garageSign,
      emissive: new THREE.Color("#ffffff"),
      emissiveIntensity: 0.55,
      roughness: 0.35,
    }),
  );
  const signMesh = new THREE.Mesh(signGeo, signMat);
  signMesh.position.set(0, DOOR_H + 0.82, DOOR_Z + 0.26);
  group.add(signMesh);

  // Interior Steel Door Frame Posts + Vertical & Overhead Ceiling Rail Tracks
  addBox(0.18, DOOR_H + 0.2, 0.26, -DOOR_W * 0.5 - 0.08, DOOR_H * 0.5, DOOR_Z - 0.12, steelMat);
  addBox(0.18, DOOR_H + 0.2, 0.26, DOOR_W * 0.5 + 0.08, DOOR_H * 0.5, DOOR_Z - 0.12, steelMat);
  addBox(0.12, 0.14, 4.4, -DOOR_W * 0.5 - 0.06, 4.28, DOOR_Z - 2.35, steelMat, false);
  addBox(0.12, 0.14, 4.4, DOOR_W * 0.5 + 0.06, 4.28, DOOR_Z - 2.35, steelMat, false);

  // Steel Roof Trusses + 4 Overhead Twin Fluorescent Workshop Fixtures
  const tubeMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: "#f0f9ff",
    }),
  );
  for (const tz of [-3.6, 0.4, 3.8]) {
    addBox(SHOP_W - 0.5, 0.18, 0.2, 0, WALL_H - 0.22, tz, steelMat, false);
  }
  for (const [fx, fz] of [
    [-2.4, -1.8],
    [2.4, -1.8],
    [-2.4, 2.1],
    [2.4, 2.1],
  ] as [number, number][]) {
    addBox(0.42, 0.09, 2.6, fx, WALL_H - 0.38, fz, steelMat, false);
    addBox(0.1, 0.06, 2.42, fx - 0.1, WALL_H - 0.44, fz, tubeMat, false);
    addBox(0.1, 0.06, 2.42, fx + 0.1, WALL_H - 0.44, fz, tubeMat, false);
  }

  // Interior Workshop Lights (bright crisp overhead bay lighting so Porsche reflections shine!)
  const bayLightMain = new THREE.PointLight("#eef8ff", 42, 26, 1.45);
  bayLightMain.position.set(0, WALL_H - 0.65, 0.2);
  group.add(bayLightMain);

  const bayLightWarm = new THREE.PointLight("#ffe6be", 18, 18, 1.55);
  bayLightWarm.position.set(-4.2, 3.4, -3.6);
  group.add(bayLightWarm);

  // 4. Detailed Workshop Props (Red Toolbox, Workbench, Fridge with Decals, Shelves, Tires, Cone, Blue Bin)
  const toolboxMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.garageToolbox,
      roughness: 0.42,
      metalness: 0.35,
    }),
  );
  const redSteelMat = trackMat(
    new THREE.MeshStandardMaterial({ color: "#991b1b", roughness: 0.45, metalness: 0.38 }),
  );
  const fridgeMat = trackMat(
    new THREE.MeshStandardMaterial({ map: textures.garageFridge, roughness: 0.5, metalness: 0.12 }),
  );
  const creamMat = trackMat(new THREE.MeshStandardMaterial({ color: "#dcd2bd", roughness: 0.6 }));
  const woodMat = trackMat(new THREE.MeshStandardMaterial({ color: "#78553a", roughness: 0.85 }));
  const blueBinMat = trackMat(
    new THREE.MeshStandardMaterial({ color: "#1d4ed8", roughness: 0.55 }),
  );
  const coneMat = trackMat(new THREE.MeshStandardMaterial({ color: "#f97316", roughness: 0.55 }));
  const rubberMat = trackMat(new THREE.MeshStandardMaterial({ color: "#18181b", roughness: 0.9 }));
  const cartonMat = trackMat(new THREE.MeshStandardMaterial({ color: "#c29b68", roughness: 0.88 }));

  // Back-left mechanic workbench + red tool chest + overhead cabinet + orange cone + blue bin
  addBox(2.8, 0.95, 1.0, -5.0, 0.475, -5.9, redSteelMat);
  const tbFrontGeo = trackGeo(new THREE.PlaneGeometry(1.5, 0.86));
  const tbFront = new THREE.Mesh(tbFrontGeo, toolboxMat);
  tbFront.position.set(-5.0, 0.48, -5.39);
  group.add(tbFront);
  addBox(3.0, 0.08, 1.08, -5.0, 0.98, -5.9, woodMat);
  // Overhead dark red cabinet + cardboard boxes on top
  addBox(2.8, 0.9, 0.65, -4.8, 2.75, -6.1, redSteelMat);
  addBox(0.7, 0.42, 0.52, -5.3, 3.41, -6.1, cartonMat);
  addBox(0.75, 0.45, 0.55, -4.4, 3.42, -6.1, cartonMat);
  // Orange safety cone + blue shop recycle bin
  const coneGeo = trackGeo(new THREE.ConeGeometry(0.24, 0.72, 10));
  const coneMesh = new THREE.Mesh(coneGeo, coneMat);
  coneMesh.position.set(-5.85, 1.36, -5.8);
  group.add(coneMesh);
  addBox(0.56, 0.88, 0.48, -3.3, 0.44, -5.85, blueBinMat);

  // Back-right retro decal fridge + top boxes + metal storage shelf
  addBox(1.05, 2.15, 0.95, 4.4, 1.075, -5.75, creamMat);
  const frFrontGeo = trackGeo(new THREE.PlaneGeometry(1.02, 2.1));
  const frFront = new THREE.Mesh(frFrontGeo, fridgeMat);
  frFront.position.set(4.4, 1.08, -5.26);
  group.add(frFront);
  addBox(0.75, 0.4, 0.58, 4.4, 2.35, -5.75, cartonMat);

  // Metal shelving rack on right wall
  for (const sy of [0.12, 0.92, 1.72, 2.48]) {
    addBox(1.1, 0.06, 2.6, 6.75, sy, -3.5, steelMat, false);
  }
  for (const sz of [-4.7, -2.3]) {
    addBox(0.08, 2.52, 0.08, 6.25, 1.26, sz, steelMat, false);
    addBox(0.08, 2.52, 0.08, 7.25, 1.26, sz, steelMat, false);
  }
  addBox(0.68, 0.42, 0.7, 6.75, 1.96, -4.0, cartonMat);
  addBox(0.58, 0.38, 0.58, 6.75, 1.14, -3.1, redSteelMat);

  // Stacked spare Porsche slick tires along left wall
  const tireGeo = trackGeo(new THREE.TorusGeometry(0.42, 0.16, 10, 20));
  tireGeo.rotateX(Math.PI / 2);
  for (let i = 0; i < 3; i++) {
    const tire = new THREE.Mesh(tireGeo, rubberMat);
    tire.position.set(-6.6, 0.17 + i * 0.31, -2.4);
    tire.castShadow = true;
    group.add(tire);
  }

  // Side inspection window letting golden sunlight in on left wall
  const winGlassGeo = trackGeo(new THREE.PlaneGeometry(2.6, 1.35));
  winGlassGeo.rotateY(Math.PI / 2);
  const winMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: "#fef3c7",
      transparent: true,
      opacity: 0.72,
    }),
  );
  const winMesh = new THREE.Mesh(winGlassGeo, winMat);
  winMesh.position.set(-SHOP_W * 0.5 + 0.2, 2.75, -3.6);
  group.add(winMesh);

  // 5. Animated 4-Panel Roll-Up Garage Door
  const doorPanels: THREE.Group[] = [];
  const panelGeo = trackGeo(new THREE.BoxGeometry(DOOR_W, PANEL_H - 0.02, 0.11));
  const plainPanelMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.garageDoorPanel,
      roughness: 0.45,
      metalness: 0.55,
    }),
  );
  const windowPanelMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.garageDoorWindowPanel,
      roughness: 0.42,
      metalness: 0.5,
    }),
  );

  for (let i = 0; i < 4; i++) {
    const pGroup = new THREE.Group();
    const mesh = new THREE.Mesh(panelGeo, i === 2 ? windowPanelMat : plainPanelMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    pGroup.add(mesh);
    group.add(pGroup);
    doorPanels.push(pGroup);
  }

  let doorOpen = 0;
  let elapsed = 0;

  const updateDoorTransforms = () => {
    const travel = doorOpen * 3.95;
    for (let i = 0; i < 4; i++) {
      const s = i * PANEL_H + travel;
      const pGroup = doorPanels[i]!;
      if (s <= DOOR_H) {
        pGroup.position.set(0, PANEL_H * 0.5 + s, DOOR_Z - 0.14);
        pGroup.rotation.x = 0;
      } else if (s <= DOOR_H + 0.85) {
        const u = (s - DOOR_H) / 0.85;
        pGroup.position.set(0, 4.32 - u * 0.08, DOOR_Z - 0.14 - u * 0.85);
        pGroup.rotation.x = (-Math.PI / 2) * u;
      } else {
        const horiz = s - (DOOR_H + 0.85);
        pGroup.position.set(0, 4.24, DOOR_Z - 0.99 - horiz);
        pGroup.rotation.x = -Math.PI / 2;
      }
    }
  };
  updateDoorTransforms();

  const stepDoor = (targetOpen: number, dt: number) => {
    elapsed += dt;
    const clampedTarget = Math.min(1, Math.max(0, targetOpen));
    const diff = clampedTarget - doorOpen;
    if (Math.abs(diff) > 0.001) {
      const rate = 1.35 * dt;
      doorOpen += Math.abs(diff) <= rate ? diff : Math.sign(diff) * rate;
      updateDoorTransforms();
    }
    // Gentle pulse on the trigger pad ring while closed/idle
    const pulse = 0.72 + Math.sin(elapsed * 4.2) * 0.24;
    triggerRingMat.opacity = doorOpen > 0.4 ? 0.35 : pulse;
    triggerInnerMat.opacity = doorOpen > 0.4 ? 0.12 : 0.18 + Math.sin(elapsed * 4.2) * 0.08;
  };

  // 6. Solid Wall Colliders Leaving the 6.2 m Doorway Clear
  const addLocalWallCollider = (x0: number, z0: number, x1: number, z1: number) => {
    const [ax, az] = toWorldXZ(x0, z0);
    const [bx, bz] = toWorldXZ(x1, z1);
    addSolidSegment(colliders, {
      ax,
      az,
      bx,
      bz,
      r: 0.32,
      minY: floorY - 1,
      maxY: floorY + WALL_H,
    });
  };
  addLocalWallCollider(-SHOP_W * 0.5, -SHOP_D * 0.5, SHOP_W * 0.5, -SHOP_D * 0.5); // Back wall
  addLocalWallCollider(-SHOP_W * 0.5, -SHOP_D * 0.5, -SHOP_W * 0.5, DOOR_Z); // Left wall
  addLocalWallCollider(SHOP_W * 0.5, -SHOP_D * 0.5, SHOP_W * 0.5, DOOR_Z); // Right wall
  addLocalWallCollider(-SHOP_W * 0.5, DOOR_Z, -DOOR_W * 0.5 - 0.25, DOOR_Z); // Front-left pier
  addLocalWallCollider(DOOR_W * 0.5 + 0.25, DOOR_Z, SHOP_W * 0.5, DOOR_Z); // Front-right pier

  return {
    group,
    groundParts,
    stepDoor,
    getDoorOpen: () => doorOpen,
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
