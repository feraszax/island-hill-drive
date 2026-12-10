import { Suspense, useCallback, useEffect, useMemo, useState, type PointerEvent } from "react";
import { Canvas } from "@react-three/fiber";
import { Environment, Lightformer, Sky } from "@react-three/drei";
import { Armchair, Car, Disc, House, MoveHorizontal, RotateCcw } from "lucide-react";
import * as THREE from "three";
import { Highway } from "./scene/Highway";
import { Player } from "./scene/Player";
import { GarageMenu } from "./ui/GarageMenu";
import { Minimap } from "./ui/Minimap";
import { TouchControls } from "./ui/TouchControls";
import {
  dragView,
  game,
  ground,
  returnToShowroom,
  setInsideView,
  subscribeGarageMode,
  toggleBlinker,
  type GarageMode,
  type SteeringMode,
} from "./store";
import { stepCar, type CarInput } from "./sim/car";

const WATER_LEVEL = -1.15;
// Golden-hour sun low enough to glow in the sky ahead of the highway and cast long warm shadows
const SUN: [number, number, number] = [460, 145, 580];
const SUN_FAR: [number, number, number] = [SUN[0] * 3.8, SUN[1] * 3.8, SUN[2] * 3.8];
const HAZE = "#f2cfb0";
const BLOCKED_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"]);

function makeSunCoronaTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  const grad = ctx.createRadialGradient(128, 128, 6, 128, 128, 126);
  grad.addColorStop(0, "rgba(255, 254, 244, 1)");
  grad.addColorStop(0.22, "rgba(255, 224, 148, 0.92)");
  grad.addColorStop(0.55, "rgba(255, 165, 72, 0.35)");
  grad.addColorStop(1, "rgba(255, 130, 30, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function SkySunDisc() {
  const coronaTex = useMemo(() => makeSunCoronaTexture(), []);
  useEffect(() => () => coronaTex.dispose(), [coronaTex]);

  return (
    <group position={SUN_FAR}>
      <mesh>
        <sphereGeometry args={[72, 20, 20]} />
        <meshBasicMaterial color="#fff8db" fog={false} />
      </mesh>
      <sprite scale={[780, 780, 1]}>
        <spriteMaterial
          map={coronaTex}
          color="#ffd78c"
          transparent
          opacity={0.9}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
          fog={false}
        />
      </sprite>
    </group>
  );
}

function useKeyboard(toggleView: () => void) {
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (BLOCKED_KEYS.has(e.code)) e.preventDefault();
      if (e.code === "KeyC" && !e.repeat) toggleView();
      if (e.code === "KeyQ" && !e.repeat) toggleBlinker("left");
      if (e.code === "KeyE" && !e.repeat) toggleBlinker("right");
      game.keys.add(e.code);
    };
    const up = (e: KeyboardEvent) => game.keys.delete(e.code);
    const clear = () => {
      game.keys.clear();
      game.touch.gas = false;
      game.touch.brake = false;
      game.touch.steer = 0;
      game.touch.steerLeft = false;
      game.touch.steerRight = false;
      game.touch.handbrake = false;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", clear);
    };
  }, [toggleView]);
}

/** Where the look drag was last seen; movementX is unreliable for touch. */
const lookFrom = { x: 0, y: 0 };

function endLook(e: PointerEvent<HTMLDivElement>) {
  if (e.pointerId === game.view.pointer) game.view.pointer = -1;
}

/** Dev-only handle for checking the game from scripts: live state and a fixed-step fast-forward. */
function useDebugHandle() {
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const handle = {
      get car() {
        return game.car;
      },
      ground,
      get view() {
        return game.view;
      },
      get custom() {
        return game.custom;
      },
      get garage() {
        return game.garage;
      },
      sim(seconds: number, input: CarInput) {
        for (let t = 0; t < seconds && game.car; t += 1 / 60) {
          const events = stepCar(game.car, input, 1 / 60, ground, game.colliders, {
            engineLevel: game.custom.engineLevel,
            brakeLevel: game.custom.brakeLevel,
          });
          game.stepDynamics?.(1 / 60, events);
        }
        return game.car;
      },
    };
    (window as unknown as { __game?: typeof handle }).__game = handle;
  }, []);
}

export function Game() {
  const [ready, setReady] = useState(false);
  const [inside, setInside] = useState(false);
  const [steeringMode, setSteeringMode] = useState<SteeringMode>(game.steeringMode);
  const [garageMode, setLocalGarageMode] = useState<GarageMode>(game.garage.mode);

  useEffect(() => {
    return subscribeGarageMode(setLocalGarageMode);
  }, []);

  const toggleView = useCallback(() => {
    setInsideView(!game.view.inside);
    setInside(game.view.inside);
  }, []);

  const toggleSteeringMode = useCallback(() => {
    const next: SteeringMode = game.steeringMode === "wheel" ? "arrows" : "wheel";
    game.steeringMode = next;
    game.touch.steer = 0;
    game.touch.steerLeft = false;
    game.touch.steerRight = false;
    setSteeringMode(next);
  }, []);

  useKeyboard(toggleView);
  useDebugHandle();

  return (
    <main
      className="fixed inset-0 touch-none overflow-hidden bg-sky select-none"
      {...(ready ? { "data-scene-ready": "true" } : {})}
    >
      <h1 className="sr-only">Horizon Highway Drive — a 3D Porsche driving game</h1>
      <div
        data-control="look"
        className="absolute inset-0 touch-none"
        onPointerDown={(e) => {
          if (game.view.pointer !== -1) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          game.view.pointer = e.pointerId;
          lookFrom.x = e.clientX;
          lookFrom.y = e.clientY;
        }}
        onPointerMove={(e) => {
          if (e.pointerId !== game.view.pointer) return;
          dragView(e.clientX - lookFrom.x, e.clientY - lookFrom.y);
          lookFrom.x = e.clientX;
          lookFrom.y = e.clientY;
        }}
        onPointerUp={endLook}
        onPointerCancel={endLook}
        onLostPointerCapture={endLook}
      >
        <Canvas
          shadows
          dpr={[1, 1.75]}
          camera={{ fov: 60, near: 0.3, far: 6000, position: [0, 40, -60] }}
          gl={{
            antialias: true,
            powerPreference: "high-performance",
            toneMapping: THREE.ACESFilmicToneMapping,
            toneMappingExposure: 1.08,
          }}
        >
          <color attach="background" args={[HAZE]} />
          <fog attach="fog" args={[HAZE, 380, 2500]} />
          <Sky
            sunPosition={SUN}
            distance={4000}
            turbidity={7.5}
            rayleigh={2.4}
            mieCoefficient={0.008}
            mieDirectionalG={0.86}
          />
          <SkySunDisc />

          <hemisphereLight args={["#ffe3c2", "#596a3a", 0.95]} />
          <directionalLight
            ref={(light) => {
              game.sunLight = light;
            }}
            position={SUN}
            intensity={2.9}
            color="#ffd09b"
            castShadow
            shadow-mapSize={[2048, 2048]}
            shadow-bias={-0.0005}
            shadow-normalBias={0.03}
            shadow-camera-near={10}
            shadow-camera-far={420}
            shadow-camera-left={-75}
            shadow-camera-right={75}
            shadow-camera-top={75}
            shadow-camera-bottom={-75}
          />
          <Environment resolution={128}>
            <color attach="background" args={["#d89a6a"]} />
            <Lightformer
              intensity={3.2}
              color="#fff1db"
              position={[0, 6, 0]}
              rotation-x={Math.PI / 2}
              scale={[16, 16, 1]}
            />
            <Lightformer
              intensity={2.4}
              color="#ffb469"
              position={[8, 2.5, 8]}
              rotation-y={-Math.PI / 2}
              scale={[14, 4, 1]}
            />
            <Lightformer
              intensity={1.1}
              color="#8ab4db"
              position={[-7, 3, -5]}
              rotation-y={Math.PI / 2}
              scale={[14, 4, 1]}
            />
            <Lightformer
              intensity={0.7}
              color="#6f7a4f"
              position={[0, -4, 0]}
              rotation-x={-Math.PI / 2}
              scale={[22, 22, 1]}
            />
          </Environment>

          <mesh rotation-x={-Math.PI / 2} position-y={WATER_LEVEL}>
            <planeGeometry args={[8000, 8000]} />
            <meshStandardMaterial
              color="#237591"
              roughness={0.14}
              metalness={0.16}
              transparent
              opacity={0.86}
            />
          </mesh>

          <Suspense fallback={null}>
            <Highway />
          </Suspense>
          <Suspense fallback={null}>
            <Player sunPos={SUN} onReady={() => setReady(true)} />
          </Suspense>
        </Canvas>
      </div>

      {/* Golden-hour lens flare overlay (screen-projected in Player.tsx when facing the sun) */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div
          ref={(el) => {
            game.lensFlareEl = el;
          }}
          style={{ opacity: 0 }}
          className="absolute -translate-x-1/2 -translate-y-1/2 transition-opacity duration-75"
        >
          <div className="size-56 rounded-full bg-[radial-gradient(circle,rgba(255,250,225,0.92)_0%,rgba(255,196,105,0.42)_38%,rgba(255,140,40,0)_72%)]" />
          <div className="absolute top-1/2 left-1/2 h-2.5 w-[28rem] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[linear-gradient(90deg,transparent_0%,rgba(255,220,160,0.45)_30%,rgba(255,250,235,0.9)_50%,rgba(255,220,160,0.45)_70%,transparent_100%)]" />
        </div>
        <div
          ref={(el) => {
            game.lensGhostsEl = el;
          }}
          style={{ opacity: 0 }}
          className="absolute -translate-x-1/2 -translate-y-1/2 transition-opacity duration-75"
        >
          <div className="size-24 rounded-full border border-amber-200/35 bg-[radial-gradient(circle,rgba(255,210,130,0.22)_0%,rgba(255,170,90,0.08)_70%,transparent_100%)]" />
          <div className="mt-10 ml-14 size-12 rounded-full border border-cyan-200/30 bg-amber-300/15" />
        </div>
      </div>

      {!ready && (
        <div className="absolute inset-0 flex items-center justify-center bg-sky">
          <p className="font-display text-2xl font-semibold tracking-[0.3em] text-hud uppercase">
            Loading highway…
          </p>
        </div>
      )}

      {/* Top HUD bar: Radar Minimap + Gear/Speed (left), Forza Skill Score (center), Controls (right) */}
      {garageMode === "driving" && (
        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between p-4 pt-[calc(1rem+env(safe-area-inset-top))]">
          <div className="flex items-start gap-3">
            <Minimap />

            {/* Speedometer, 6-speed gear indicator & live RPM bar */}
            <div className="min-w-[10.5rem] rounded-2xl border border-hud-foreground/20 bg-hud/85 px-3.5 py-2.5 text-hud-foreground shadow-lg">
              <div className="flex items-center gap-3">
                <div className="flex flex-col items-center">
                  <span className="font-display text-[0.6rem] font-semibold tracking-widest text-hud-foreground/70 uppercase">
                    Gear
                  </span>
                  <span
                    ref={(el) => {
                      game.gearEl = el;
                    }}
                    data-reverse="false"
                    className="flex size-10 items-center justify-center rounded-xl border border-hud-accent/50 bg-hud-accent/20 font-display text-2xl font-bold text-hud-accent data-[reverse=true]:border-red-400 data-[reverse=true]:bg-red-500/25 data-[reverse=true]:text-red-300"
                  >
                    1
                  </span>
                </div>
                <div className="flex items-baseline gap-1.5">
                  <span
                    ref={(el) => {
                      game.speedEl = el;
                    }}
                    className="font-display text-5xl leading-none font-bold italic tabular-nums"
                  >
                    0
                  </span>
                  <span className="font-display text-sm font-semibold tracking-widest text-hud-accent uppercase">
                    km/h
                  </span>
                </div>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-black/45">
                <div
                  ref={(el) => {
                    game.rpmBarEl = el;
                  }}
                  data-redline="false"
                  style={{ width: "8%" }}
                  className="h-full rounded-full bg-gradient-to-r from-emerald-400 via-amber-400 to-orange-500 transition-[width] duration-75 data-[redline=true]:from-orange-500 data-[redline=true]:to-red-500"
                />
              </div>
            </div>
          </div>

          {/* Forza-style Skill Score Pop-Up & Banked Total */}
          <div className="flex flex-col items-center gap-1.5">
            <div className="rounded-full border border-hud-foreground/20 bg-hud/80 px-3.5 py-1 font-display text-xs font-semibold tracking-widest text-hud-foreground uppercase">
              Skill Score:{" "}
              <span
                ref={(el) => {
                  game.skillBankEl = el;
                }}
                className="font-bold text-amber-300 tabular-nums"
              >
                0
              </span>
            </div>

            <div
              ref={(el) => {
                game.skillBannerEl = el;
              }}
              data-visible="false"
              className="flex flex-col items-center rounded-2xl border border-amber-300/45 bg-hud/90 px-5 py-2 text-center shadow-xl transition-all duration-200 data-[visible=false]:scale-90 data-[visible=false]:opacity-0 data-[visible=true]:scale-100 data-[visible=true]:opacity-100"
            >
              <span
                ref={(el) => {
                  game.skillLabelEl = el;
                }}
                className="font-display text-lg font-extrabold tracking-[0.16em] text-amber-300 uppercase italic"
              >
                GREAT SPEED!
              </span>
              <div className="flex items-baseline gap-2">
                <span
                  ref={(el) => {
                    game.skillPointsEl = el;
                  }}
                  className="font-display text-2xl font-bold text-hud-foreground tabular-nums"
                >
                  +0
                </span>
                <span
                  ref={(el) => {
                    game.skillMultEl = el;
                  }}
                  className="rounded-md bg-amber-400 px-1.5 py-0.5 font-display text-sm font-black text-hud tabular-nums"
                >
                  ×1.0
                </span>
              </div>
            </div>
          </div>

          {/* Top-Right Action Buttons: Reset, Camera View, and Steering Mode Toggle */}
          <div className="flex flex-col items-end gap-2">
            <button
              type="button"
              onClick={returnToShowroom}
              className="pointer-events-auto flex items-center gap-2 rounded-full border border-cyan-300/35 bg-[#07111b]/85 px-4 py-2 font-display text-sm font-semibold tracking-widest text-cyan-100 uppercase shadow-lg transition hover:bg-[#102b3a] active:scale-95"
            >
              <House className="size-4" />
              Menu
            </button>
            <button
              type="button"
              onClick={() => {
                game.keys.add("KeyR");
              }}
              className="pointer-events-auto flex items-center gap-2 rounded-full border border-hud-foreground/20 bg-hud/80 px-4 py-2 font-display text-sm font-semibold tracking-widest text-hud-foreground uppercase active:bg-hud-accent active:text-hud"
            >
              <RotateCcw className="size-4" />
              Reset
            </button>
            <button
              type="button"
              onClick={toggleView}
              aria-label={inside ? "Switch to outside view" : "Switch to inside view"}
              className="pointer-events-auto flex items-center gap-2 rounded-full border border-hud-foreground/20 bg-hud/80 px-4 py-2 font-display text-sm font-semibold tracking-widest text-hud-foreground uppercase active:bg-hud-accent active:text-hud"
            >
              {inside ? <Car className="size-4" /> : <Armchair className="size-4" />}
              {inside ? "Outside" : "Inside"}
            </button>
            <button
              type="button"
              onClick={toggleSteeringMode}
              aria-label={`Switch steering controls to ${steeringMode === "wheel" ? "arrow buttons" : "steering wheel"}`}
              data-control="steering-mode"
              className="pointer-events-auto flex items-center gap-2 rounded-full border border-hud-accent/40 bg-hud/85 px-4 py-2 font-display text-sm font-semibold tracking-widest text-hud-accent uppercase active:bg-hud-accent active:text-hud"
            >
              {steeringMode === "wheel" ? (
                <MoveHorizontal className="size-4" />
              ) : (
                <Disc className="size-4" />
              )}
              {steeringMode === "wheel" ? "Arrows" : "Wheel"}
            </button>
          </div>
        </div>
      )}

      {garageMode === "driving" && (
        <>
          <div className="pointer-events-none absolute bottom-3 left-1/2 hidden -translate-x-1/2 rounded-full border border-hud-foreground/20 bg-hud/80 px-5 py-1.5 font-display text-xs tracking-wider text-hud-foreground lg:block">
            <b className="text-hud-accent">W/↑</b> gas · <b className="text-hud-accent">S/↓</b>{" "}
            brake · <b className="text-hud-accent">A/D</b> steer ·{" "}
            <b className="text-hud-accent">Space</b> drift · <b className="text-hud-accent">Q/E</b>{" "}
            blinkers · <b className="text-hud-accent">M</b> map ·{" "}
            <b className="text-hud-accent">C</b> view · <b className="text-hud-accent">R</b> reset
          </div>

          <TouchControls steeringMode={steeringMode} />
        </>
      )}

      <GarageMenu />
    </main>
  );
}
