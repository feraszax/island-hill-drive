import { Suspense, useEffect, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { Environment, Lightformer, Sky } from "@react-three/drei";
import { RotateCcw } from "lucide-react";
import { Island } from "./scene/Island";
import { Player } from "./scene/Player";
import { TouchControls } from "./ui/TouchControls";
import { game, ground, resetCar } from "./store";
import { stepCar, type CarInput } from "./sim/car";

const WATER_LEVEL = -1.15;
const SUN: [number, number, number] = [120, 90, 60];
const HAZE = "#cfe3ee";
const BLOCKED_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"]);

function useKeyboard() {
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (BLOCKED_KEYS.has(e.code)) e.preventDefault();
      game.keys.add(e.code);
    };
    const up = (e: KeyboardEvent) => game.keys.delete(e.code);
    const clear = () => {
      game.keys.clear();
      game.touch.gas = game.touch.brake = game.touch.left = game.touch.right = false;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", clear);
    };
  }, []);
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
      sim(seconds: number, input: CarInput) {
        for (let t = 0; t < seconds && game.car; t += 1 / 60) stepCar(game.car, input, 1 / 60, ground);
        return game.car;
      },
    };
    (window as unknown as { __game?: typeof handle }).__game = handle;
  }, []);
}

export function Game() {
  const [ready, setReady] = useState(false);
  useKeyboard();
  useDebugHandle();

  return (
    <main
      className="fixed inset-0 touch-none overflow-hidden bg-sky select-none"
      {...(ready ? { "data-scene-ready": "true" } : {})}
    >
      <h1 className="sr-only">Island Drive — a 3D driving game</h1>
      <Canvas
        dpr={[1, 1.75]}
        camera={{ fov: 60, near: 0.3, far: 5000, position: [0, 40, -60] }}
        gl={{ antialias: true, powerPreference: "high-performance" }}
      >
        <color attach="background" args={[HAZE]} />
        <fog attach="fog" args={[HAZE, 250, 1500]} />
        <Sky sunPosition={SUN} distance={4000} turbidity={4} rayleigh={1.2} />
        <hemisphereLight args={["#eaf6ff", "#6f7d4f", 1.1]} />
        <directionalLight position={SUN} intensity={2.4} color="#fff2dc" />
        <Environment resolution={128}>
          <color attach="background" args={["#9fc4e0"]} />
          <Lightformer intensity={3} position={[0, 6, 0]} rotation-x={Math.PI / 2} scale={[14, 14, 1]} />
          <Lightformer intensity={1.5} color="#ffe2b8" position={[6, 2, 3]} rotation-y={-Math.PI / 2} scale={[12, 3, 1]} />
          <Lightformer intensity={1} color="#bfe0ff" position={[-6, 2, -3]} rotation-y={Math.PI / 2} scale={[12, 3, 1]} />
          <Lightformer intensity={0.6} color="#7f9a5a" position={[0, -4, 0]} rotation-x={-Math.PI / 2} scale={[20, 20, 1]} />
        </Environment>

        <mesh rotation-x={-Math.PI / 2} position-y={WATER_LEVEL}>
          <planeGeometry args={[8000, 8000]} />
          <meshStandardMaterial color="#2a8fb0" roughness={0.12} metalness={0.1} transparent opacity={0.82} />
        </mesh>

        <Suspense fallback={null}>
          <Island />
        </Suspense>
        <Suspense fallback={null}>
          <Player onReady={() => setReady(true)} />
        </Suspense>
      </Canvas>

      {!ready && (
        <div className="absolute inset-0 flex items-center justify-center bg-sky">
          <p className="font-display text-2xl font-semibold tracking-[0.3em] text-hud uppercase">
            Loading island…
          </p>
        </div>
      )}

      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between p-4 pt-[calc(1rem+env(safe-area-inset-top))]">
        <div className="rounded-2xl border border-hud-foreground/20 bg-hud/55 px-4 py-2 text-hud-foreground backdrop-blur-sm">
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
        <button
          type="button"
          onClick={() => {
            game.keys.add("KeyR");
          }}
          className="pointer-events-auto flex items-center gap-2 rounded-full border border-hud-foreground/20 bg-hud/55 px-4 py-2.5 font-display text-sm font-semibold tracking-widest text-hud-foreground uppercase backdrop-blur-sm active:bg-hud-accent active:text-hud"
        >
          <RotateCcw className="size-4" />
          Reset
        </button>
      </div>

      <div className="pointer-events-none absolute bottom-5 left-1/2 hidden -translate-x-1/2 rounded-full border border-hud-foreground/20 bg-hud/55 px-5 py-2 font-display text-sm tracking-wider text-hud-foreground backdrop-blur-sm md:pointer-fine:block">
        <b className="text-hud-accent">W / ↑</b> gas · <b className="text-hud-accent">S / ↓</b> brake
        &amp; reverse · <b className="text-hud-accent">A D / ← →</b> steer ·{" "}
        <b className="text-hud-accent">R</b> reset
      </div>

      <TouchControls />
    </main>
  );
}
