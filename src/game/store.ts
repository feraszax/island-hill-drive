// Live game state shared by the scene, the HUD and the controls. Per-frame values stay here,
// outside React, so nothing re-renders 60 times a second.
import type * as THREE from "three";
import { createCar, type CarInput, type CarState, type Ground } from "./sim/car";
import type { CarId } from "./cars";
import type { CollisionEvent, WorldColliders } from "./sim/colliders";
import { computeGpsRoute, type RoadGraph, type RoadPoint } from "./sim/gps";
import { sampleHeight, type HeightField } from "./sim/heightfield";
import type { GarageSpec } from "./sim/highway";

export interface Spawn {
  x: number;
  z: number;
  yaw: number;
}

export type SteeringMode = "wheel" | "arrows";
export type BlinkerSide = "none" | "left" | "right";
export type PaintFinish = "gloss" | "metallic" | "matte" | "pearl";
export type GarageMode =
  | "driving"
  | "showroom"
  | "choosing"
  | "entering"
  | "customizing"
  | "exiting";

export interface CarCustomization {
  paintColor: string;
  paintFinish: PaintFinish;
  /** 0 (clear) .. 100 (limo black) */
  windowTint: number;
  /** -0.07 (slammed) .. +0.14 (raised) metres */
  rideHeight: number;
  /** 0 .. 12 degrees negative camber */
  camberDeg: number;
  /** 0 .. 0.14 metres wheel spacer offset */
  wheelOffset: number;
  engineLevel: 1 | 2 | 3;
  brakeLevel: 1 | 2 | 3;
}

export interface TouchInputState {
  gas: boolean;
  brake: boolean;
  steer: number;
  steerLeft?: boolean;
  steerRight?: boolean;
  handbrake?: boolean;
}

export const DEFAULT_CUSTOMIZATION: CarCustomization = {
  paintColor: "#9ca3af",
  paintFinish: "metallic",
  windowTint: 25,
  rideHeight: 0,
  camberDeg: 0,
  wheelOffset: 0,
  engineLevel: 1,
  brakeLevel: 1,
};

type GarageModeListener = (mode: GarageMode) => void;
const garageListeners = new Set<GarageModeListener>();
const selectedCarListeners = new Set<(id: CarId) => void>();

export function subscribeGarageMode(fn: GarageModeListener): () => void {
  garageListeners.add(fn);
  return () => {
    garageListeners.delete(fn);
  };
}

export function subscribeSelectedCar(fn: (id: CarId) => void): () => void {
  selectedCarListeners.add(fn);
  return () => {
    selectedCarListeners.delete(fn);
  };
}

export function selectCar(id: CarId): void {
  if (game.selectedCarId === id) return;
  game.selectedCarId = id;
  for (const fn of selectedCarListeners) fn(id);
}

export function setGarageMode(mode: GarageMode): void {
  if (game.garage.mode === mode) return;
  game.garage.mode = mode;
  game.garage.animT = 0;
  for (const fn of garageListeners) fn(mode);
}

export const game = {
  field: null as HeightField | null,
  colliders: null as WorldColliders | null,
  roadGraph: null as RoadGraph | null,
  stepDynamics: null as ((dt: number, events: CollisionEvent[]) => void) | null,
  stepGarageDoor: null as ((targetOpen: number, dt: number) => void) | null,
  sunLight: null as THREE.DirectionalLight | null,
  spawn: { x: 0, z: 0, yaw: 0 } as Spawn,
  car: null as CarState | null,
  /** Held keyboard codes. */
  keys: new Set<string>(),
  /** Held on-screen pedals, drift button, arrow steer buttons, and steering wheel. */
  touch: {
    gas: false,
    brake: false,
    steer: 0,
    steerLeft: false,
    steerRight: false,
    handbrake: false,
  } as TouchInputState,
  steeringMode: "wheel" as SteeringMode,
  blinker: "none" as BlinkerSide,
  selectedCarId: "porsche" as CarId,
  custom: { ...DEFAULT_CUSTOMIZATION } as CarCustomization,
  /** Accumulated crash wear/scuffs (0 clean .. 1 heavily scuffed); cleared by Repair / Wash Car. */
  damage: 0,
  garage: {
    mode: "driving" as GarageMode,
    origin: "showroom" as "showroom" | "driving",
    spec: null as GarageSpec | null,
    doorOpen: 0,
    animT: 0,
    triggerCooldown: 0,
    orbitYaw: 0.55,
    orbitPitch: 0.24,
    orbitDist: 4.55,
    orbitPointer: -1,
  },
  gps: {
    target: null as { x: number; z: number; label: string } | null,
    route: [] as RoadPoint[],
    version: 0,
  },
  speedEl: null as HTMLElement | null,
  gearEl: null as HTMLElement | null,
  rpmBarEl: null as HTMLElement | null,
  lensFlareEl: null as HTMLElement | null,
  lensGhostsEl: null as HTMLElement | null,
  skillBannerEl: null as HTMLElement | null,
  skillLabelEl: null as HTMLElement | null,
  skillPointsEl: null as HTMLElement | null,
  skillMultEl: null as HTMLElement | null,
  skillBankEl: null as HTMLElement | null,
  blinkerLeftBtnEl: null as HTMLElement | null,
  blinkerRightBtnEl: null as HTMLElement | null,
  gpsDistEl: null as HTMLElement | null,
  skill: {
    activeScore: 0,
    mult: 1,
    timer: 0,
    banked: 0,
    label: "",
    airTime: 0,
    nearMissCooldowns: new Map<string, number>(),
  },
  /**
   * Camera view. `yaw`/`pitch` are the player's drag offset in radians: around the car when
   * outside, the direction of the driver's gaze when inside. `idle` counts seconds since the drag ended.
   */
  view: { inside: false, yaw: 0, pitch: 0, pointer: -1, idle: 0 },
};

/** Radians of camera turn per pixel dragged. */
export const LOOK_SENSITIVITY = 0.006;

/** Turns the camera by a drag of (dx, dy) pixels; the scene follows the finger. */
export function dragView(dx: number, dy: number): void {
  if (
    game.garage.mode === "showroom" ||
    game.garage.mode === "choosing" ||
    game.garage.mode === "customizing"
  ) {
    game.garage.orbitYaw -= dx * LOOK_SENSITIVITY;
    game.garage.orbitPitch = Math.min(
      0.75,
      Math.max(0.08, game.garage.orbitPitch + dy * LOOK_SENSITIVITY),
    );
    return;
  }
  const v = game.view;
  v.yaw -= dx * LOOK_SENSITIVITY;
  v.pitch += dy * LOOK_SENSITIVITY;
  if (v.inside) {
    v.yaw = Math.min(2.4, Math.max(-2.4, v.yaw));
    v.pitch = Math.min(0.6, Math.max(-0.6, v.pitch));
  } else {
    v.yaw = Math.atan2(Math.sin(v.yaw), Math.cos(v.yaw));
    v.pitch = Math.min(1.2, Math.max(-0.1, v.pitch));
  }
  v.idle = 0;
}

export function setInsideView(inside: boolean): void {
  const v = game.view;
  v.inside = inside;
  v.yaw = v.pitch = 0;
}

export function toggleBlinker(side: "left" | "right"): BlinkerSide {
  game.blinker = game.blinker === side ? "none" : side;
  return game.blinker;
}

export function setGpsWaypoint(x: number, z: number, label = "Waypoint"): void {
  game.gps.target = { x, z, label };
  if (game.roadGraph && game.car) {
    game.gps.route = computeGpsRoute(game.roadGraph, game.car.x, game.car.z, x, z);
  } else if (game.roadGraph) {
    game.gps.route = computeGpsRoute(game.roadGraph, game.spawn.x, game.spawn.z, x, z);
  } else {
    game.gps.route = [];
  }
  game.gps.version++;
}

export function clearGpsWaypoint(): void {
  game.gps.target = null;
  game.gps.route = [];
  game.gps.version++;
  if (game.gpsDistEl) game.gpsDistEl.textContent = "";
}

export const ground: Ground = (x, z) => (game.field ? sampleHeight(game.field, x, z) : null);

export function resetCar(): void {
  if (!game.field) return;
  game.car = createCar(game.spawn.x, game.spawn.z, game.spawn.yaw, ground);
  setGarageMode("driving");
  game.garage.triggerCooldown = 0;
  game.skill.activeScore = 0;
  game.skill.mult = 1;
  game.skill.timer = 0;
  game.skill.label = "";
  game.skill.airTime = 0;
  game.skill.nearMissCooldowns.clear();
}

/** Merges keyboard and touch into the one input the car model reads. */
export function returnToShowroom(): void {
  game.keys.clear();
  game.touch.gas = false;
  game.touch.brake = false;
  game.touch.steer = 0;
  game.touch.steerLeft = false;
  game.touch.steerRight = false;
  game.touch.handbrake = false;
  game.view.inside = false;
  game.view.yaw = 0;
  game.view.pitch = 0;
  game.view.idle = 0;
  setGarageMode("showroom");
}

export function startDriving(): void {
  game.damage = 0;
  resetCar();
}

export function readInput(keys: ReadonlySet<string>, touch: TouchInputState): CarInput {
  const gas = keys.has("KeyW") || keys.has("ArrowUp") || touch.gas;
  const brake = keys.has("KeyS") || keys.has("ArrowDown") || touch.brake;
  const left = keys.has("KeyA") || keys.has("ArrowLeft") || Boolean(touch.steerLeft);
  const right = keys.has("KeyD") || keys.has("ArrowRight") || Boolean(touch.steerRight);
  const handbrake = keys.has("Space") || Boolean(touch.handbrake);
  const steer = (right ? 1 : 0) - (left ? 1 : 0) + touch.steer;
  return {
    throttle: gas ? 1 : 0,
    brake: brake ? 1 : 0,
    steer: Math.min(1, Math.max(-1, steer)),
    ...(handbrake ? { handbrake: true } : {}),
  };
}
