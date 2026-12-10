import { useEffect, useState } from "react";
import { DoorOpen, Gauge, Palette, SlidersHorizontal, Sparkles, Wrench } from "lucide-react";
import { playRepairChime } from "../audio/crashAudio";
import {
  DEFAULT_CUSTOMIZATION,
  game,
  setGarageMode,
  subscribeGarageMode,
  type CarCustomization,
  type GarageMode,
  type PaintFinish,
} from "../store";

type TabId = "paint" | "stance" | "perf";

const PAINT_PRESETS: { name: string; hex: string }[] = [
  { name: "GT Silver", hex: "#9ca3af" },
  { name: "Guards Red", hex: "#dc2626" },
  { name: "Racing Yellow", hex: "#facc15" },
  { name: "Miami Blue", hex: "#0ea5e9" },
  { name: "Lizard Green", hex: "#4ade80" },
  { name: "Ultraviolet", hex: "#7c3aed" },
  { name: "Gulf Orange", hex: "#f97316" },
  { name: "Carrara White", hex: "#f8fafc" },
  { name: "Chalk", hex: "#d6d3d1" },
  { name: "Jet Black", hex: "#18181b" },
];

const FINISHES: { id: PaintFinish; label: string }[] = [
  { id: "gloss", label: "Gloss" },
  { id: "metallic", label: "Metallic" },
  { id: "matte", label: "Matte" },
  { id: "pearl", label: "Pearl" },
];

export function GarageMenu() {
  const [mode, setMode] = useState<GarageMode>(game.garage.mode);
  const [tab, setTab] = useState<TabId>("paint");
  const [custom, setCustom] = useState<CarCustomization>(() => ({ ...game.custom }));
  const [damage, setDamage] = useState(() => game.damage);
  const [washedMsg, setWashedMsg] = useState(false);

  useEffect(() => {
    return subscribeGarageMode((next) => {
      setMode(next);
      if (next === "customizing") {
        setCustom({ ...game.custom });
        setDamage(game.damage);
        setWashedMsg(false);
      }
    });
  }, []);

  if (mode === "entering") {
    return (
      <div className="pointer-events-none fixed inset-x-0 bottom-8 flex justify-center px-4">
        <div className="rounded-xl border border-emerald-400/40 bg-[#0c141d]/92 px-5 py-2.5 font-display text-sm font-bold tracking-[0.2em] text-emerald-300 uppercase shadow-xl">
          Entering Custom Garage…
        </div>
      </div>
    );
  }

  if (mode === "exiting") {
    return (
      <div className="pointer-events-none fixed inset-x-0 bottom-8 flex justify-center px-4">
        <div className="rounded-xl border border-amber-400/40 bg-[#0c141d]/92 px-5 py-2.5 font-display text-sm font-bold tracking-[0.2em] text-amber-300 uppercase shadow-xl">
          Rolling Out…
        </div>
      </div>
    );
  }

  if (mode !== "customizing") return null;

  const update = <K extends keyof CarCustomization>(key: K, value: CarCustomization[K]) => {
    game.custom[key] = value;
    setCustom((prev) => ({ ...prev, [key]: value }));
  };

  const handleWashRepair = () => {
    game.damage = 0;
    setDamage(0);
    setWashedMsg(true);
    playRepairChime();
    window.setTimeout(() => setWashedMsg(false), 1800);
  };

  const handleResetStock = () => {
    Object.assign(game.custom, DEFAULT_CUSTOMIZATION);
    setCustom({ ...DEFAULT_CUSTOMIZATION });
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-30 flex flex-col justify-between p-3 sm:p-5">
      {/* Top workshop header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="pointer-events-auto flex items-center gap-3 rounded-2xl border border-hud-foreground/20 bg-[#0c141d]/92 px-4 py-2.5 text-hud-foreground shadow-xl">
          <Wrench className="size-5 text-emerald-400" />
          <div>
            <h2 className="font-display text-base font-extrabold tracking-widest uppercase">
              Custom Garage
            </h2>
            <p className="text-[0.7rem] text-hud-foreground/70">
              Drag anywhere above to orbit 360° around your Porsche
            </p>
          </div>
        </div>

        <div className="pointer-events-auto flex items-center gap-2">
          <button
            type="button"
            onClick={handleWashRepair}
            data-control="repair-wash"
            className="flex items-center gap-2 rounded-xl border border-cyan-400/45 bg-[#0e2230]/95 px-3.5 py-2 font-display text-xs font-bold tracking-wider text-cyan-200 uppercase shadow-lg active:scale-95"
          >
            <Sparkles className="size-4 text-cyan-300" />
            {washedMsg
              ? "Showroom Clean!"
              : damage > 0.04
                ? `Repair & Wash (${Math.round(damage * 100)}% wear)`
                : "Repair / Wash Car"}
          </button>

          <button
            type="button"
            onClick={() => setGarageMode("exiting")}
            data-control="exit-garage"
            className="flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 font-display text-xs font-extrabold tracking-wider text-slate-950 uppercase shadow-lg active:scale-95"
          >
            <DoorOpen className="size-4" />
            Exit Garage
          </button>
        </div>
      </div>

      {/* Bottom docked customization console */}
      <div className="pointer-events-auto mx-auto w-full max-w-2xl rounded-2xl border border-hud-foreground/20 bg-[#0c141d]/94 p-3.5 text-hud-foreground shadow-2xl sm:p-4">
        {/* Category tabs */}
        <div className="mb-3 flex items-center justify-between gap-2 border-b border-white/10 pb-2.5">
          <div className="flex gap-1.5">
            {(
              [
                { id: "paint", label: "Paint & Tint", Icon: Palette },
                { id: "stance", label: "Suspension", Icon: SlidersHorizontal },
                { id: "perf", label: "Performance", Icon: Gauge },
              ] as const
            ).map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 font-display text-xs font-bold tracking-wider uppercase transition-colors ${
                  tab === id
                    ? "bg-amber-400 text-slate-950"
                    : "bg-white/10 text-hud-foreground/80 hover:bg-white/15"
                }`}
              >
                <Icon className="size-3.5" />
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleResetStock}
            className="rounded-lg border border-white/15 px-2.5 py-1 font-display text-[0.65rem] font-semibold tracking-wider text-hud-foreground/75 uppercase hover:bg-white/10"
          >
            Stock Setup
          </button>
        </div>

        {/* Tab 1: Paint Color, Finish & Window Tint */}
        {tab === "paint" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs font-semibold tracking-wider uppercase">
                <span>Body Color</span>
                <label className="flex cursor-pointer items-center gap-1.5 text-amber-300">
                  <span>Custom</span>
                  <input
                    type="color"
                    aria-label="Custom body paint color"
                    value={custom.paintColor}
                    onChange={(e) => update("paintColor", e.target.value)}
                    className="h-6 w-8 cursor-pointer rounded border border-white/30 bg-transparent p-0"
                  />
                </label>
              </div>
              <div className="grid grid-cols-5 gap-2">
                {PAINT_PRESETS.map((p) => (
                  <button
                    key={p.hex}
                    type="button"
                    title={p.name}
                    aria-label={`Paint ${p.name}`}
                    onClick={() => update("paintColor", p.hex)}
                    style={{ backgroundColor: p.hex }}
                    className={`h-7 rounded-lg border-2 transition-transform active:scale-95 ${
                      custom.paintColor.toLowerCase() === p.hex.toLowerCase()
                        ? "scale-105 border-amber-400 ring-2 ring-amber-400/40"
                        : "border-white/25"
                    }`}
                  />
                ))}
              </div>
            </div>

            <div className="flex flex-col justify-between gap-3">
              <div>
                <span className="mb-1.5 block text-xs font-semibold tracking-wider uppercase">
                  Paint Finish
                </span>
                <div className="grid grid-cols-4 gap-1.5">
                  {FINISHES.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => update("paintFinish", f.id)}
                      className={`rounded-lg py-1.5 font-display text-[0.7rem] font-bold tracking-wider uppercase ${
                        custom.paintFinish === f.id
                          ? "bg-emerald-400 text-slate-950"
                          : "bg-white/10 text-hud-foreground/85 hover:bg-white/15"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1 flex justify-between text-xs font-semibold tracking-wider uppercase">
                  <span>Window Tint</span>
                  <span className="font-mono text-amber-300">{custom.windowTint}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  aria-label="Window tint percentage"
                  value={custom.windowTint}
                  onChange={(e) => update("windowTint", Number(e.target.value))}
                  className="h-2 w-full cursor-pointer accent-amber-400"
                />
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Ride Height, Wheel Camber & Wheel Offset */}
        {tab === "stance" && (
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <div className="mb-1 flex justify-between text-xs font-semibold tracking-wider uppercase">
                <span>Ride Height</span>
                <span className="font-mono text-amber-300">
                  {custom.rideHeight >= 0 ? "+" : ""}
                  {Math.round(custom.rideHeight * 1000)} mm
                </span>
              </div>
              <input
                type="range"
                min={-0.07}
                max={0.14}
                step={0.005}
                aria-label="Ride height"
                value={custom.rideHeight}
                onChange={(e) => update("rideHeight", Number(e.target.value))}
                className="h-2 w-full cursor-pointer accent-amber-400"
              />
              <div className="mt-1 flex justify-between text-[0.65rem] text-hud-foreground/60 uppercase">
                <span>Slammed</span>
                <span>Raised</span>
              </div>
            </div>

            <div>
              <div className="mb-1 flex justify-between text-xs font-semibold tracking-wider uppercase">
                <span>Wheel Camber</span>
                <span className="font-mono text-amber-300">-{custom.camberDeg.toFixed(1)}°</span>
              </div>
              <input
                type="range"
                min={0}
                max={12}
                step={0.5}
                aria-label="Wheel camber angle"
                value={custom.camberDeg}
                onChange={(e) => update("camberDeg", Number(e.target.value))}
                className="h-2 w-full cursor-pointer accent-amber-400"
              />
              <div className="mt-1 flex justify-between text-[0.65rem] text-hud-foreground/60 uppercase">
                <span>0° Stock</span>
                <span>-12° Stance</span>
              </div>
            </div>

            <div>
              <div className="mb-1 flex justify-between text-xs font-semibold tracking-wider uppercase">
                <span>Wheel Offset</span>
                <span className="font-mono text-amber-300">
                  +{Math.round(custom.wheelOffset * 1000)} mm
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={0.14}
                step={0.005}
                aria-label="Wheel offset"
                value={custom.wheelOffset}
                onChange={(e) => update("wheelOffset", Number(e.target.value))}
                className="h-2 w-full cursor-pointer accent-amber-400"
              />
              <div className="mt-1 flex justify-between text-[0.65rem] text-hud-foreground/60 uppercase">
                <span>Flush</span>
                <span>Wide Track</span>
              </div>
            </div>
          </div>
        )}

        {/* Tab 3: Engine / Turbo & Brake Upgrades */}
        {tab === "perf" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <span className="mb-1.5 block text-xs font-semibold tracking-wider uppercase">
                Engine & Turbo Upgrade
              </span>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { lvl: 1, name: "Stock", sub: "180 km/h" },
                    { lvl: 2, name: "Sport Tune", sub: "216 km/h" },
                    { lvl: 3, name: "Twin-Turbo", sub: "260 km/h" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.lvl}
                    type="button"
                    onClick={() => update("engineLevel", opt.lvl)}
                    className={`rounded-xl border px-2 py-2 text-center transition-colors ${
                      custom.engineLevel === opt.lvl
                        ? "border-amber-400 bg-amber-400 text-slate-950"
                        : "border-white/15 bg-white/10 text-hud-foreground hover:bg-white/15"
                    }`}
                  >
                    <div className="font-display text-xs font-extrabold uppercase">{opt.name}</div>
                    <div className="text-[0.65rem] opacity-80">{opt.sub}</div>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="mb-1.5 block text-xs font-semibold tracking-wider uppercase">
                Brake & Tire Package
              </span>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { lvl: 1, name: "Stock", sub: "1.0× Grip" },
                    { lvl: 2, name: "Sport", sub: "1.3× Brake" },
                    { lvl: 3, name: "Ceramic", sub: "1.7× Brake" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.lvl}
                    type="button"
                    onClick={() => update("brakeLevel", opt.lvl)}
                    className={`rounded-xl border px-2 py-2 text-center transition-colors ${
                      custom.brakeLevel === opt.lvl
                        ? "border-emerald-400 bg-emerald-400 text-slate-950"
                        : "border-white/15 bg-white/10 text-hud-foreground hover:bg-white/15"
                    }`}
                  >
                    <div className="font-display text-xs font-extrabold uppercase">{opt.name}</div>
                    <div className="text-[0.65rem] opacity-80">{opt.sub}</div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
