// Live game state shared by the scene, the HUD and the controls. Per-frame values stay here,
// outside React, so nothing re-renders 60 times a second.
import { createCar, type CarInput, type CarState, type Ground } from "./sim/car";
import { sampleHeight, type HeightField } from "./sim/heightfield";

export interface Spawn {
  x: number;
  z: number;
  yaw: number;
}

export const game = {
  field: null as HeightField | null,
  spawn: { x: 0, z: 0, yaw: 0 } as Spawn,
  car: null as CarState | null,
  /** Held keyboard codes. */
  keys: new Set<string>(),
  /** Held on-screen pedals, and the on-screen steering wheel: -1 (full left) .. 1 (full right). */
  touch: { gas: false, brake: false, steer: 0 },
  speedEl: null as HTMLElement | null,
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

export const ground: Ground = (x, z) => (game.field ? sampleHeight(game.field, x, z) : null);

export function resetCar(): void {
  if (!game.field) return;
  game.car = createCar(game.spawn.x, game.spawn.z, game.spawn.yaw, ground);
}

/** Merges keyboard and touch into the one input the car model reads. */
export function readInput(
  keys: ReadonlySet<string>,
  touch: { gas: boolean; brake: boolean; steer: number },
): CarInput {
  const gas = keys.has("KeyW") || keys.has("ArrowUp") || touch.gas;
  const brake = keys.has("KeyS") || keys.has("ArrowDown") || touch.brake;
  const left = keys.has("KeyA") || keys.has("ArrowLeft");
  const right = keys.has("KeyD") || keys.has("ArrowRight");
  const steer = (right ? 1 : 0) - (left ? 1 : 0) + touch.steer;
  return { throttle: gas ? 1 : 0, brake: brake ? 1 : 0, steer: Math.min(1, Math.max(-1, steer)) };
}
