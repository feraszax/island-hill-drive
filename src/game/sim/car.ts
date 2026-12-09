// Arcade car model. Pure TypeScript: no React, no three.js.
// Convention: at yaw 0 the car faces +Z; forward = (sin yaw, cos yaw); the car's left is +X.
// steer +1 = right, which lowers yaw.

export interface CarInput {
  /** 0..1 */
  throttle: number;
  /** 0..1: brakes while rolling forward, then reverses */
  brake: number;
  /** -1 (left) .. 1 (right) */
  steer: number;
}

export interface CarState {
  x: number;
  y: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  vy: number;
  /** smoothed steering, -1..1 */
  steer: number;
  /** nose-up angle following the slope, radians */
  pitch: number;
  /** left-side-up angle following the slope, radians */
  roll: number;
  /** signed speed along the car's nose, m/s */
  speed: number;
  /** accumulated wheel travel, metres */
  travel: number;
  grounded: boolean;
}

/** Ground height at a world position, or null where there is nothing to drive on. */
export type Ground = (x: number, z: number) => number | null;

// Feel constants (metres, seconds).
export const TOP_SPEED = 50;
export const REVERSE_TOP_SPEED = 12;
export const ENGINE_ACCEL = 15;
export const REVERSE_ACCEL = 9;
export const BRAKE_DECEL = 30;
/** Air drag under power, and the stronger engine braking when off the pedals. */
export const DRAG = 0.04;
export const COAST_DRAG = 0.45;
export const GRIP = 6;
export const TURN_RATE = 2.4;
export const TURN_FULL_SPEED = 6;
export const TURN_FADE_SPEED = 30;
export const STEER_RATE = 4.5;
export const GRAVITY = 20;
export const SLOPE_PULL = 0.55;
export const ORIENT_RATE = 12;
/** Ground that drops away faster than this (m/s) leaves the car airborne. */
export const STICK_SPEED = 5;
/** Steeper ground than this rise-per-metre acts as a wall. */
export const MAX_CLIMB = 1.4;
/** Half wheelbase and half track, used to tilt the car to the slope. */
export const HALF_WHEELBASE = 1.25;
export const HALF_TRACK = 0.8;
/** Ground lower than this is deep water: the car cannot drive into it. */
export const MIN_GROUND_Y = -1.6;
const MAX_DT = 0.05;

export function createCar(x: number, z: number, yaw: number, ground: Ground): CarState {
  return {
    x,
    y: ground(x, z) ?? 0,
    z,
    yaw,
    vx: 0,
    vz: 0,
    vy: 0,
    steer: 0,
    pitch: 0,
    roll: 0,
    speed: 0,
    travel: 0,
    grounded: true,
  };
}

interface Footing {
  h: number;
  pitch: number;
  roll: number;
}

function footing(ground: Ground, x: number, z: number, yaw: number): Footing | null {
  const centre = ground(x, z);
  if (centre === null) return null;
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  const front = ground(x + fx * HALF_WHEELBASE, z + fz * HALF_WHEELBASE) ?? centre;
  const back = ground(x - fx * HALF_WHEELBASE, z - fz * HALF_WHEELBASE) ?? centre;
  const left = ground(x + fz * HALF_TRACK, z - fx * HALF_TRACK) ?? centre;
  const right = ground(x - fz * HALF_TRACK, z + fx * HALF_TRACK) ?? centre;
  return {
    h: (front + back + left + right) / 4,
    pitch: Math.atan2(front - back, HALF_WHEELBASE * 2),
    roll: Math.atan2(left - right, HALF_TRACK * 2),
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function stepCar(s: CarState, input: CarInput, rawDt: number, ground: Ground): void {
  const dt = Math.min(rawDt, MAX_DT);
  if (dt <= 0) return;

  s.steer += clamp(clamp(input.steer, -1, 1) - s.steer, -STEER_RATE * dt, STEER_RATE * dt);

  let fx = Math.sin(s.yaw);
  let fz = Math.cos(s.yaw);
  let vLong = s.vx * fx + s.vz * fz;
  let vLat = s.vx * fz - s.vz * fx;

  if (s.grounded) {
    const turn =
      (clamp(vLong / TURN_FULL_SPEED, -1, 1) * TURN_RATE) / (1 + Math.abs(vLong) / TURN_FADE_SPEED);
    s.yaw -= s.steer * turn * dt;

    const throttle = clamp(input.throttle, 0, 1);
    const brake = clamp(input.brake, 0, 1);
    if (throttle > 0) {
      if (vLong < -0.5) vLong = Math.min(0, vLong + BRAKE_DECEL * throttle * dt);
      else vLong += ENGINE_ACCEL * throttle * Math.max(0, 1 - vLong / TOP_SPEED) * dt;
    }
    if (brake > 0) {
      if (vLong > 0.5) vLong = Math.max(0, vLong - BRAKE_DECEL * brake * dt);
      else vLong -= REVERSE_ACCEL * brake * Math.max(0, 1 + vLong / REVERSE_TOP_SPEED) * dt;
    }
    vLong -= GRAVITY * SLOPE_PULL * Math.sin(s.pitch) * dt;
    vLong *= Math.exp(-(throttle > 0 || brake > 0 ? DRAG : COAST_DRAG) * dt);
    vLat *= Math.exp(-GRIP * dt);
    // Parked: hold still on gentle ground instead of creeping.
    if (throttle === 0 && brake === 0 && Math.abs(vLong) < 0.6 && Math.abs(s.pitch) < 0.2) {
      vLong = 0;
    }
  }

  fx = Math.sin(s.yaw);
  fz = Math.cos(s.yaw);
  s.vx = fx * vLong + fz * vLat;
  s.vz = fz * vLong - fx * vLat;

  const nextX = s.x + s.vx * dt;
  const nextZ = s.z + s.vz * dt;
  const dist = Math.hypot(s.vx, s.vz) * dt;
  let foot = footing(ground, nextX, nextZ, s.yaw);
  const blocked =
    foot === null ||
    foot.h < MIN_GROUND_Y ||
    (s.grounded && foot.h - s.y > MAX_CLIMB * dist + 0.25);
  if (blocked) {
    // Edge of the map, deep water or a wall: stop with a small bounce.
    s.vx *= -0.2;
    s.vz *= -0.2;
    vLong *= -0.2;
    foot = footing(ground, s.x, s.z, s.yaw);
  } else {
    s.x = nextX;
    s.z = nextZ;
  }

  const prevY = s.y;
  s.vy -= GRAVITY * dt;
  const freeY = prevY + s.vy * dt;
  if (foot === null) {
    s.y = freeY;
    s.grounded = false;
  } else if (freeY <= foot.h + STICK_SPEED * dt) {
    // On the ground: ride the surface and carry its vertical speed for crests.
    s.vy = clamp((foot.h - prevY) / dt, -20, 20);
    s.y = foot.h;
    s.grounded = true;
    const k = 1 - Math.exp(-ORIENT_RATE * dt);
    s.pitch += (foot.pitch - s.pitch) * k;
    s.roll += (foot.roll - s.roll) * k;
  } else {
    s.y = freeY;
    s.grounded = false;
  }

  s.speed = vLong;
  s.travel += vLong * dt;
}
