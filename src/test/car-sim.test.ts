import { describe, expect, it } from "vitest";
import { createCar, stepCar, GRAVITY, MIN_GROUND_Y, TOP_SPEED, type Ground } from "@/game/sim/car";
import {
  addBreakableProp,
  addSolidBox,
  addSolidCircle,
  BREAK_SPEED_MS,
  checkNearMiss,
  createWorldColliders,
} from "@/game/sim/colliders";
import { computeGpsRoute, createRoadGraph, measureRouteDistance } from "@/game/sim/gps";
import { createHeightField, rasterizeTriangles, sampleHeight } from "@/game/sim/heightfield";
import {
  CITY_Y,
  createHighwayPath,
  getGarageSpec,
  getLaneSpawn,
  isInsideHighwayLoop,
  samplePath,
} from "@/game/sim/highway";
import { readInput, setGarageMode, toggleBlinker } from "@/game/store";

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
    expect(readInput(new Set(["KeyW", "KeyD"]), NO_TOUCH)).toEqual({
      throttle: 1,
      brake: 0,
      steer: 1,
    });
    expect(readInput(new Set(["ArrowDown", "ArrowLeft"]), NO_TOUCH)).toEqual({
      throttle: 0,
      brake: 1,
      steer: -1,
    });
    expect(readInput(new Set(), { gas: true, brake: false, steer: 1 })).toEqual({
      throttle: 1,
      brake: 0,
      steer: 1,
    });
    expect(readInput(new Set(), { gas: false, brake: true, steer: -0.4 })).toEqual({
      throttle: 0,
      brake: 1,
      steer: -0.4,
    });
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

describe("curving highway", () => {
  it("connects tiles in a closed loop with flat city junctions, hills, and curves", () => {
    const tileLen = 247.29;
    const path = createHighwayPath(tileLen, 10);
    let minY = Infinity;
    let maxY = -Infinity;
    let maxSlope = 0;
    let maxCurvature = 0;

    for (let s = 0; s <= path.totalLength; s += 5) {
      const p = samplePath(path, s);
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);
      maxSlope = Math.max(maxSlope, Math.abs(p.slope));
      maxCurvature = Math.max(maxCurvature, Math.abs(p.curvature));
      expect(p.y).toBeGreaterThan(MIN_GROUND_Y);
    }

    expect(minY).toBeCloseTo(CITY_Y, 2);
    expect(maxY - minY).toBeGreaterThan(9);
    expect(maxSlope).toBeLessThan(0.15);
    expect(maxCurvature).toBeGreaterThan(0.006);

    // 4 cardinal city junctions are flat at CITY_Y
    for (let q = 0; q < 4; q++) {
      const j = samplePath(path, path.totalLength * 0.25 * q);
      expect(j.y).toBeCloseTo(CITY_Y, 3);
      expect(Math.abs(j.slope)).toBeLessThan(0.005);
    }

    // Closed-loop wrap continuity across s = 0 and s = totalLength
    const start = samplePath(path, 0);
    const end = samplePath(path, path.totalLength - 0.001);
    expect(Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z)).toBeLessThan(0.02);

    // Tile boundary continuity
    const a = samplePath(path, tileLen - 0.001);
    const b = samplePath(path, tileLen + 0.001);
    expect(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)).toBeLessThan(0.01);

    // City center sits inside the loop, outer horizon sits outside
    expect(isInsideHighwayLoop(path, 0, 0, 24)).toBe(true);
    expect(isInsideHighwayLoop(path, 500, 500, 0)).toBe(false);
  });

  it("spawns the car centered in the right lane approaching the west junction", () => {
    const path = createHighwayPath(247.29, 10);
    const spawnS = path.totalLength - 55;
    const spawn = getLaneSpawn(path, spawnS, 2.4);
    const center = samplePath(path, spawnS);
    expect(Math.hypot(spawn.x - center.x, spawn.z - center.z)).toBeCloseTo(2.4, 4);
    expect(spawn.yaw).toBeCloseTo(center.heading, 4);
  });
});

describe("collisions, breakables, and suspension", () => {
  it("slides cleanly along angled buildings and stops at tree trunks", () => {
    const colliders = createWorldColliders();
    // Building blocking +Z around z in [20, 40], wide enough to catch the 30-deg angled path
    addSolidBox(colliders, { minX: -10, minZ: 20, maxX: 30, maxZ: 40 });
    // Tree trunk at (45, 18)
    addSolidCircle(colliders, { x: 45, z: 18, r: 0.5 });

    // Angled impact against building face should slide along +X rather than dead-stopping or tunneling into [20, 40]
    const car = createCar(0, 0, Math.PI / 6, flat);
    let sawSolid = false;
    for (let i = 0; i < 60 * 5; i++) {
      const evs = stepCar(car, GAS, DT, flat, colliders);
      if (evs.some((e) => e.kind === "solid")) sawSolid = true;
      if (car.x < 29.5) expect(car.z).toBeLessThanOrEqual(20.1);
    }
    expect(sawSolid).toBe(true);
    expect(car.x).toBeGreaterThan(12);

    // Direct hit against tree trunk blocks forward progress
    const treeCar = createCar(45, 0, 0, flat);
    let hitTree = false;
    for (let i = 0; i < 60 * 4; i++) {
      const evs = stepCar(treeCar, GAS, DT, flat, colliders);
      if (evs.some((e) => e.kind === "solid")) hitTree = true;
      expect(treeCar.z).toBeLessThan(18);
    }
    expect(hitTree).toBe(true);
  });

  it("treats streetlamps and signs as solid below 40 km/h and breaks them at 40+ km/h", () => {
    const colliders = createWorldColliders();
    const slowId = addBreakableProp(colliders, {
      kind: "lamp",
      x: 0,
      y: 0,
      z: 10,
      yaw: 0,
      radius: 0.4,
      height: 7.2,
    });
    const fastId = addBreakableProp(colliders, {
      kind: "sign",
      x: 20,
      y: 0,
      z: 30,
      yaw: 0,
      radius: 0.36,
      height: 3.5,
    });

    // Under 40 km/h (~25 km/h = 7 m/s): pole stays solid & unbroken
    const slowCar = createCar(0, 4, 0, flat);
    slowCar.vz = BREAK_SPEED_MS * 0.6;
    slowCar.speed = slowCar.vz;
    let bumpedSlow = false;
    for (let i = 0; i < 60; i++) {
      const evs = stepCar(slowCar, { throttle: 0, brake: 0, steer: 0 }, DT, flat, colliders);
      if (evs.some((e) => e.kind === "pole_solid")) bumpedSlow = true;
    }
    expect(bumpedSlow).toBe(true);
    expect(colliders.props[slowId]!.broken).toBe(false);
    expect(slowCar.z).toBeLessThan(10);

    // At >= 40 km/h (~65 km/h = 18 m/s): breaks sign loose and keeps ~90% forward momentum
    const fastCar = createCar(20, 22, 0, flat);
    fastCar.vz = BREAK_SPEED_MS * 1.6;
    fastCar.speed = fastCar.vz;
    let brokeFast = false;
    let speedRightAfterBreak = 0;
    for (let i = 0; i < 60; i++) {
      const evs = stepCar(fastCar, { throttle: 0, brake: 0, steer: 0 }, DT, flat, colliders);
      if (evs.some((e) => e.kind === "pole_break")) {
        brokeFast = true;
        speedRightAfterBreak = fastCar.speed;
      }
    }
    expect(brokeFast).toBe(true);
    expect(colliders.props[fastId]!.broken).toBe(true);
    expect(fastCar.z).toBeGreaterThan(32);
    expect(speedRightAfterBreak).toBeGreaterThan(BREAK_SPEED_MS * 1.3);
  });

  it("reports positive longAccel on acceleration, negative on braking, and bumpImpulse on landing", () => {
    const ledge: Ground = (_x, z) => (z < 20 ? 6 : 0);
    const car = createCar(0, 0, 0, ledge);
    for (let i = 0; i < 60; i++) stepCar(car, GAS, DT, ledge);
    expect(car.longAccel).toBeGreaterThan(5);

    stepCar(car, { throttle: 0, brake: 1, steer: 0 }, DT, ledge);
    expect(car.longAccel).toBeLessThan(-10);

    let maxBump = 0;
    for (let i = 0; i < 60 * 3; i++) {
      stepCar(car, GAS, DT, ledge);
      maxBump = Math.max(maxBump, car.bumpImpulse);
    }
    expect(maxBump).toBeGreaterThan(4);
  });
});

describe("6-speed gearbox, drifting, bollards, and near miss", () => {
  it("upshifts through 6 automatic gears with shiftedUp signal and shifts into R when reversing", () => {
    const car = createCar(0, 0, 0, flat);
    let upshifts = 0;
    let maxGear = 1;
    for (let i = 0; i < 60 * 20; i++) {
      stepCar(car, GAS, DT, flat);
      if (car.shiftedUp) upshifts++;
      if (car.gear > maxGear) maxGear = car.gear;
    }
    expect(upshifts).toBeGreaterThanOrEqual(5);
    expect(maxGear).toBe(6);
    expect(car.rpm).toBeGreaterThan(5000);

    for (let i = 0; i < 60 * 5; i++) {
      stepCar(car, { throttle: 0, brake: 1, steer: 0 }, DT, flat);
    }
    expect(car.gear).toBe(-1);
  });

  it("slides rear tires with high driftAmount when handbrake and steering are engaged", () => {
    const car = createCar(0, 0, 0, flat);
    for (let i = 0; i < 120; i++) stepCar(car, GAS, DT, flat);

    let peakDrift = 0;
    for (let i = 0; i < 90; i++) {
      stepCar(car, { throttle: 0.7, brake: 0, steer: 1, handbrake: true }, DT, flat);
      peakDrift = Math.max(peakDrift, car.driftAmount);
    }
    expect(peakDrift).toBeGreaterThan(0.25);
  });

  it("breaks roadside bollards at >= 40 km/h and detects near misses at high speed", () => {
    const colliders = createWorldColliders();
    const bollardId = addBreakableProp(colliders, {
      kind: "bollard",
      x: 0,
      y: 0,
      z: 18,
      yaw: 0,
      radius: 0.28,
      height: 1.05,
    });
    addSolidCircle(colliders, { x: 2.1, z: 36, r: 0.45 });

    // Near miss passing a solid tree at x=0 while tree edge sits ~1.65 m away at 25 m/s
    const racer = createCar(0, 36, 0, flat);
    racer.vz = 25;
    racer.speed = 25;
    const nearMiss = checkNearMiss(racer, colliders);
    expect(nearMiss).not.toBeNull();

    // Smash bollard cleanly at > 40 km/h
    const smasher = createCar(0, 12, 0, flat);
    smasher.vz = BREAK_SPEED_MS * 1.5;
    smasher.speed = smasher.vz;
    let broke = false;
    for (let i = 0; i < 45; i++) {
      const evs = stepCar(smasher, GAS, DT, flat, colliders);
      if (evs.some((e) => e.kind === "pole_break" && e.propKind === "bollard")) broke = true;
    }
    expect(broke).toBe(true);
    expect(colliders.props[bollardId]!.broken).toBe(true);
  });

  it("supports handbrake, arrow steering buttons, and turn signal toggles", () => {
    expect(
      readInput(new Set(["Space"]), {
        gas: false,
        brake: false,
        steer: 0,
        steerLeft: true,
        steerRight: false,
        handbrake: false,
      }),
    ).toEqual({
      throttle: 0,
      brake: 0,
      steer: -1,
      handbrake: true,
    });

    expect(toggleBlinker("left")).toBe("left");
    expect(toggleBlinker("left")).toBe("none");
    expect(toggleBlinker("right")).toBe("right");
    expect(toggleBlinker("right")).toBe("none");
  });
});

describe("GPS routing, drive-in garage, and performance upgrades", () => {
  it("builds a connected road graph, routes to the garage & city roundabout, and exposes GarageSpec", () => {
    const path = createHighwayPath(247.29, 10);
    const garage = getGarageSpec(path);
    // Garage sits outside the right highway shoulder ahead of spawn
    expect(isInsideHighwayLoop(path, garage.bayX, garage.bayZ, 0)).toBe(false);
    expect(Math.hypot(garage.bayX - garage.roadX, garage.bayZ - garage.roadZ)).toBeGreaterThan(20);
    expect(garage.triggerRadius).toBeGreaterThan(2);

    const graph = createRoadGraph(path);
    const spawn = getLaneSpawn(path, path.totalLength - 55, 2.4);

    const toGarage = computeGpsRoute(graph, spawn.x, spawn.z, garage.triggerX, garage.triggerZ);
    expect(toGarage.length).toBeGreaterThanOrEqual(2);
    expect(measureRouteDistance(toGarage)).toBeGreaterThan(60);

    const toCity = computeGpsRoute(graph, spawn.x, spawn.z, 0, 22);
    expect(toCity.length).toBeGreaterThanOrEqual(4);
    expect(measureRouteDistance(toCity)).toBeGreaterThan(200);
  });

  it("scales top speed and braking force with engineLevel and brakeLevel upgrades", () => {
    const stockCar = createCar(0, 0, 0, flat);
    const turboCar = createCar(0, 0, 0, flat);
    for (let i = 0; i < 60 * 14; i++) {
      stepCar(stockCar, GAS, DT, flat, null, { engineLevel: 1, brakeLevel: 1 });
      stepCar(turboCar, GAS, DT, flat, null, { engineLevel: 3, brakeLevel: 3 });
    }
    expect(turboCar.speed).toBeGreaterThan(TOP_SPEED + 8);
    expect(turboCar.speed).toBeGreaterThan(stockCar.speed + 10);

    // Ceramic brakes decelerate faster from 40 m/s
    const stockBraker = createCar(0, 0, 0, flat);
    const ceramicBraker = createCar(0, 0, 0, flat);
    stockBraker.vz = stockBraker.speed = 40;
    ceramicBraker.vz = ceramicBraker.speed = 40;
    for (let i = 0; i < 45; i++) {
      stepCar(stockBraker, { throttle: 0, brake: 1, steer: 0 }, DT, flat, null, { brakeLevel: 1 });
      stepCar(ceramicBraker, { throttle: 0, brake: 1, steer: 0 }, DT, flat, null, {
        brakeLevel: 3,
      });
    }
    expect(ceramicBraker.speed).toBeLessThan(stockBraker.speed - 3);
  });

  it("orbits the garage camera cleanly when customizing mode is active", async () => {
    const { dragView, game, LOOK_SENSITIVITY } = await import("@/game/store");
    const prevYaw = game.garage.orbitYaw;
    setGarageMode("customizing");
    dragView(80, 30);
    expect(game.garage.orbitYaw).toBeCloseTo(prevYaw - 80 * LOOK_SENSITIVITY, 4);
    setGarageMode("driving");
  });
});
