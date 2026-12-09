import { describe, expect, it } from "vitest";
import { createCar, stepCar, GRAVITY, MIN_GROUND_Y, TOP_SPEED, type Ground } from "@/game/sim/car";
import {
  createHeightField,
  rasterizeTriangles,
  sampleHeight,
} from "@/game/sim/heightfield";
import { readInput } from "@/game/store";

const flat: Ground = () => 0;
const hills: Ground = (x, z) => 6 * Math.sin(x / 25) * Math.cos(z / 30) + 8;
const GAS = { throttle: 1, brake: 0, steer: 0 };
const NO_TOUCH = { gas: false, brake: false, steer: 0 };
const DT = 1 / 60;

describe("terrain height grid", () => {
  it("returns the surface height of the triangles it was built from", () => {
    const field = createHeightField(0, 0, 10, 10, 1);
    // A slope rising 0.5 m per metre along x, made of two triangles.
    const positions = [0, 0, 0, 10, 5, 0, 10, 5, 10, 0, 0, 10];
    rasterizeTriangles(field, positions, [0, 1, 2, 0, 2, 3]);
    expect(sampleHeight(field, 4.3, 7.1)).toBeCloseTo(2.15, 4);
    expect(sampleHeight(field, 9.9, 0.2)).toBeCloseTo(4.95, 4);
    expect(sampleHeight(field, 12, 5)).toBeNull();
  });
});

describe("car on terrain", () => {
  it("never falls through hills while driving flat out and steering", () => {
    const car = createCar(0, 0, 0, hills);
    for (let i = 0; i < 60 * 40; i++) {
      stepCar(car, { throttle: 1, brake: 0, steer: Math.sin(i / 90) }, DT, hills);
      expect(car.y).toBeGreaterThanOrEqual((hills(car.x, car.z) ?? 0) - 0.35);
    }
    expect(Math.hypot(car.x, car.z)).toBeGreaterThan(50);
  });

  it("rests on the ground when parked on a slope-free spot", () => {
    const car = createCar(3, 4, 1, flat);
    for (let i = 0; i < 120; i++) stepCar(car, { throttle: 0, brake: 0, steer: 0 }, DT, flat);
    expect(car.y).toBe(0);
    expect(car.grounded).toBe(true);
    expect(car.x).toBeCloseTo(3);
  });

  it("stops at deep water instead of driving in", () => {
    const shore: Ground = (_x, z) => (z < 20 ? 0 : MIN_GROUND_Y - 1);
    const car = createCar(0, 0, 0, shore);
    for (let i = 0; i < 60 * 10; i++) stepCar(car, GAS, DT, shore);
    expect(car.z).toBeLessThan(20);
  });
});

describe("weight", () => {
  it("falls with strong gravity when it drives off a ledge", () => {
    const ledge: Ground = (_x, z) => (z < 30 ? 10 : 0);
    const car = createCar(0, 0, 0, ledge);
    let airFrames = 0;
    for (let i = 0; i < 60 * 8 && car.z < 60; i++) {
      stepCar(car, GAS, DT, ledge);
      if (!car.grounded) airFrames++;
    }
    expect(GRAVITY).toBeGreaterThan(30);
    expect(airFrames).toBeGreaterThan(10);
    // A 10 m drop takes about 0.77 s at this gravity; well under a second.
    expect(airFrames).toBeLessThan(60);
    expect(car.y).toBe(0);
  });
});

describe("controls", () => {
  it("gas drives forward and approaches top speed", () => {
    const car = createCar(0, 0, 0, flat);
    for (let i = 0; i < 60 * 20; i++) stepCar(car, GAS, DT, flat);
    expect(car.z).toBeGreaterThan(100);
    expect(Math.abs(car.x)).toBeLessThan(1e-6);
    expect(car.speed).toBeGreaterThan(TOP_SPEED * 0.8);
    expect(car.speed).toBeLessThanOrEqual(TOP_SPEED);
  });

  it("brake stops the car, then reverses it", () => {
    const car = createCar(0, 0, 0, flat);
    for (let i = 0; i < 120; i++) stepCar(car, GAS, DT, flat);
    expect(car.speed).toBeGreaterThan(5);
    for (let i = 0; i < 60 * 4; i++) stepCar(car, { throttle: 0, brake: 1, steer: 0 }, DT, flat);
    expect(car.speed).toBeLessThan(-2);
  });

  it("steering right turns the car to the right of its heading", () => {
    // Facing +Z, the car's right-hand side is -X.
    const car = createCar(0, 0, 0, flat);
    for (let i = 0; i < 180; i++) stepCar(car, { throttle: 1, brake: 0, steer: 1 }, DT, flat);
    expect(car.x).toBeLessThan(-1);
  });

  it("maps keys, pedals and the steering wheel to the same inputs", () => {
    expect(readInput(new Set(["KeyW", "KeyD"]), NO_TOUCH)).toEqual({ throttle: 1, brake: 0, steer: 1 });
    expect(readInput(new Set(["ArrowDown", "ArrowLeft"]), NO_TOUCH)).toEqual({ throttle: 0, brake: 1, steer: -1 });
    expect(readInput(new Set(), { gas: true, brake: false, steer: 1 })).toEqual({ throttle: 1, brake: 0, steer: 1 });
    expect(readInput(new Set(), { gas: false, brake: true, steer: -0.4 })).toEqual({ throttle: 0, brake: 1, steer: -0.4 });
    // Wheel and keys together never steer harder than full lock.
    expect(readInput(new Set(["KeyD"]), { gas: false, brake: false, steer: 0.7 }).steer).toBe(1);
  });
});

describe("camera view", () => {
  it("dragging turns the view, within limits when inside the car", async () => {
    const { dragView, game, setInsideView, LOOK_SENSITIVITY } = await import("@/game/store");
    setInsideView(false);
    dragView(100, 50);
    expect(game.view.yaw).toBeCloseTo(-100 * LOOK_SENSITIVITY);
    expect(game.view.pitch).toBeCloseTo(50 * LOOK_SENSITIVITY);
    dragView(0, -10000);
    expect(game.view.pitch).toBe(-0.1);
    setInsideView(true);
    expect(game.view).toMatchObject({ inside: true, yaw: 0, pitch: 0 });
    dragView(-10000, 10000);
    expect(game.view.yaw).toBe(2.4);
    expect(game.view.pitch).toBe(0.6);
    setInsideView(false);
  });
});
