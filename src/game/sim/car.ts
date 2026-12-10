// Arcade car model. Pure TypeScript: no React, no three.js.
// Convention: at yaw 0 the car faces +Z; forward = (sin yaw, cos yaw); the car's left is +X.
// steer +1 = right, which lowers yaw.

import { resolveCarCollisions, type CollisionEvent, type WorldColliders } from "./colliders";

export interface CarInput {
  /** 0..1 */
  throttle: number;
  /** 0..1: brakes while rolling forward, then reverses */
  brake: number;
  /** -1 (left) .. 1 (right) */
  steer: number;
  /** Handbrake / drift engagement */
  handbrake?: boolean;
}

export interface CarTuning {
  engineLevel?: 1 | 2 | 3;
  brakeLevel?: 1 | 2 | 3;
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
  /** longitudinal acceleration/braking force (m/s^2) for squat/dive suspension */
  longAccel: number;
  /** vertical landing/bump impulse (m/s) for suspension bounce */
  bumpImpulse: number;
  /** accumulated wheel travel, metres */
  travel: number;
  grounded: boolean;
  /** automatic gearbox: -1 reverse, 1..6 forward gears */
  gear: number;
  /** engine RPM (1100..7800) */
  rpm: number;
  /** true for the simulation step in which an automatic upshift occurred */
  shiftedUp: boolean;
  /** rear-wheel slide intensity (0..1) for tire smoke & screech */
  driftAmount: number;
}

/** Ground height at a world position, or null where there is nothing to drive on. */
export type Ground = (x: number, z: number) => number | null;

// Feel constants (metres, seconds).
export const TOP_SPEED = 50;
export const REVERSE_TOP_SPEED = 12;
export const ENGINE_ACCEL = 12;
export const REVERSE_ACCEL = 9;
export const BRAKE_DECEL = 26;
/** Air drag under power, and the stronger engine braking when off the pedals. */
export const DRAG = 0.04;
export const COAST_DRAG = 0.3;
export const GRIP = 5;
export const DRIFT_GRIP = 1.15;
export const TURN_RATE = 2.2;
export const TURN_FULL_SPEED = 6;
export const TURN_FADE_SPEED = 30;
export const STEER_RATE = 3.5;
export const GRAVITY = 34;
export const SLOPE_PULL = 0.45;
export const ORIENT_RATE = 9;
/** Ground that drops away faster than this (m/s) leaves the car airborne. */
export const STICK_SPEED = 6;
/** Steeper ground than this rise-per-metre acts as a wall. */
export const MAX_CLIMB = 1.4;
/** Half wheelbase and half track, used to tilt the car to the slope. */
export const HALF_WHEELBASE = 1.25;
export const HALF_TRACK = 0.8;
/** Ground lower than this is deep water: the car cannot drive into it. */
export const MIN_GROUND_Y = -1.6;
const MAX_DT = 0.05;

// 6-speed automatic gearbox shift points (m/s) with hysteresis matched to highway acceleration
const GEAR_UP_SPEEDS = [0, 9.5, 16.5, 23.5, 30.5, 37.0, 999];
const GEAR_DOWN_SPEEDS = [0, -1, 6.5, 12.5, 19.0, 26.0, 32.5];
const GEAR_MIN_RPM_SPEED = [0, 0, 6.0, 12.0, 18.5, 25.5, 32.0];
const GEAR_MAX_RPM_SPEED = [0, 10.2, 17.5, 24.5, 31.5, 38.0, 44.5];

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
    longAccel: 0,
    bumpImpulse: 0,
    travel: 0,
    grounded: true,
    gear: 1,
    rpm: 1100,
    shiftedUp: false,
    driftAmount: 0,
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

export function stepCar(
  s: CarState,
  input: CarInput,
  rawDt: number,
  ground: Ground,
  colliders?: WorldColliders | null,
  tuning?: CarTuning,
): CollisionEvent[] {
  const dt = Math.min(rawDt, MAX_DT);
  if (dt <= 0) return [];

  const engLvl = tuning?.engineLevel ?? 1;
  const brkLvl = tuning?.brakeLevel ?? 1;
  const accelMult = engLvl === 3 ? 1.58 : engLvl === 2 ? 1.28 : 1.0;
  const topSpeed = engLvl === 3 ? 72 : engLvl === 2 ? 60 : TOP_SPEED;
  const brakeMult = brkLvl === 3 ? 1.68 : brkLvl === 2 ? 1.32 : 1.0;
  const baseGrip = brkLvl === 3 ? 6.5 : brkLvl === 2 ? 5.75 : GRIP;

  s.steer += clamp(clamp(input.steer, -1, 1) - s.steer, -STEER_RATE * dt, STEER_RATE * dt);

  let fx = Math.sin(s.yaw);
  let fz = Math.cos(s.yaw);
  let vLong = s.vx * fx + s.vz * fz;
  let vLat = s.vx * fz - s.vz * fx;
  const startVLong = vLong;
  const throttle = clamp(input.throttle, 0, 1);
  const brake = clamp(input.brake, 0, 1);
  const drifting = Boolean(input.handbrake) && s.grounded && Math.abs(vLong) > 3.5;

  if (s.grounded) {
    const turnScale = drifting ? 1.48 : 1.0;
    const turn =
      (clamp(vLong / TURN_FULL_SPEED, -1, 1) * TURN_RATE * turnScale) /
      (1 + Math.abs(vLong) / TURN_FADE_SPEED);
    s.yaw -= s.steer * turn * dt;

    if (throttle > 0) {
      if (vLong < -0.5) vLong = Math.min(0, vLong + BRAKE_DECEL * brakeMult * throttle * dt);
      else vLong += ENGINE_ACCEL * accelMult * throttle * Math.max(0, 1 - vLong / topSpeed) * dt;
    }
    if (brake > 0) {
      if (vLong > 0.5) vLong = Math.max(0, vLong - BRAKE_DECEL * brakeMult * brake * dt);
      else vLong -= REVERSE_ACCEL * brake * Math.max(0, 1 + vLong / REVERSE_TOP_SPEED) * dt;
    }
    if (drifting) {
      vLong *= Math.exp(-0.55 * dt);
    }
    vLong -= GRAVITY * SLOPE_PULL * Math.sin(s.pitch) * dt;
    vLong *= Math.exp(-(throttle > 0 || brake > 0 ? DRAG : COAST_DRAG) * dt);
    vLat *= Math.exp(-(drifting ? DRIFT_GRIP : baseGrip) * dt);
    // Parked: hold still on gentle ground instead of creeping.
    if (throttle === 0 && brake === 0 && Math.abs(vLong) < 0.6 && Math.abs(s.pitch) < 0.2) {
      vLong = 0;
    }
  }

  s.longAccel = s.grounded ? clamp((vLong - startVLong) / dt, -32, 22) : 0;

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
    // Edge of the map, deep water or a steep drop wall: stop with a small bounce.
    s.vx *= -0.2;
    s.vz *= -0.2;
    vLong *= -0.2;
    foot = footing(ground, s.x, s.z, s.yaw);
  } else {
    s.x = nextX;
    s.z = nextZ;
  }

  let events: CollisionEvent[] = [];
  if (colliders) {
    events = resolveCarCollisions(s, colliders);
    if (events.length > 0) {
      vLong = s.vx * fx + s.vz * fz;
      vLat = s.vx * fz - s.vz * fx;
      foot = footing(ground, s.x, s.z, s.yaw);
    }
  }

  const prevY = s.y;
  const prevVy = s.vy;
  s.vy -= GRAVITY * dt;
  const freeY = prevY + s.vy * dt;
  s.bumpImpulse = 0;

  if (foot === null) {
    s.y = freeY;
    s.grounded = false;
  } else if (freeY <= foot.h + STICK_SPEED * dt) {
    // On the ground: ride the surface and carry its vertical speed for crests.
    const nextVy = clamp((foot.h - prevY) / dt, -30, 30);
    if (!s.grounded && prevVy < -2.2) {
      s.bumpImpulse = Math.min(18, -prevVy);
    } else if (s.grounded && nextVy - prevVy > 2.5) {
      s.bumpImpulse = Math.min(10, (nextVy - prevVy) * 0.45);
    }
    s.vy = nextVy;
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

  // Update 6-speed automatic gearbox & RPM
  s.shiftedUp = false;
  const prevGear = s.gear;
  if (vLong < -0.4) {
    s.gear = -1;
    const ratio = clamp(-vLong / REVERSE_TOP_SPEED, 0, 1);
    s.rpm = Math.round(1400 + ratio * 4800);
  } else {
    if (s.gear < 1) s.gear = 1;
    while (s.gear < 6 && vLong >= GEAR_UP_SPEEDS[s.gear]!) {
      s.gear++;
    }
    while (s.gear > 1 && vLong < GEAR_DOWN_SPEEDS[s.gear]!) {
      s.gear--;
    }
    if (s.gear > prevGear && prevGear >= 1 && s.grounded && throttle > 0.25 && vLong > 4) {
      s.shiftedUp = true;
    }
    const lo = GEAR_MIN_RPM_SPEED[s.gear]!;
    const hi = GEAR_MAX_RPM_SPEED[s.gear]!;
    const ratio = clamp((vLong - lo) / Math.max(1, hi - lo), 0, 1);
    const idle = s.gear === 1 && vLong < 0.8 ? 1100 + throttle * 1600 : 2350;
    s.rpm = Math.round(clamp(idle + ratio * 5350 + throttle * 250, 1100, 7800));
  }

  // Update drift intensity from lateral slip & handbrake slide
  if (s.grounded && (Math.abs(vLat) > 1.8 || (drifting && Math.abs(s.steer) > 0.12))) {
    const slip = clamp((Math.abs(vLat) - 1.2) / 7.5, 0, 1);
    const hbFloor = drifting ? 0.35 : 0;
    s.driftAmount = Math.max(slip, hbFloor);
  } else {
    s.driftAmount = 0;
  }

  return events;
}
