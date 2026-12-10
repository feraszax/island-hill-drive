import { useEffect, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  DoorOpen,
  Gauge,
  Palette,
  SlidersHorizontal,
  Sparkles,
  Wrench,
} from "lucide-react";
import { CAR_CATALOG, getCarCatalogEntry } from "../cars";
import { playRepairChime } from "../audio/crashAudio";
import {
  DEFAULT_CUSTOMIZATION,
  game,
  selectCar,
  setGarageMode,
  startDriving,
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
  { name: "Night Navy", hex: "#172554" },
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

function ShowroomButton({
  children,
  onClick,
  accent = false,
}: {
  children: ReactNode;
  onClick: () => void;
  accent?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`group flex w-full items-center justify-between border px-5 py-3.5 text-left font-display text-base font-extrabold tracking-[0.18em] uppercase transition-all duration-200 hover:-translate-x-1 hover:border-white/70 active:scale-[0.98] sm:w-64 ${
        accent
          ? "border-emerald-300 bg-emerald-400 text-slate-950 shadow-[0_0_32px_rgba(74,222,128,0.28)] hover:bg-emerald-300"
          : "border-white/20 bg-[#07111b]/88 text-white shadow-xl backdrop-blur-md hover:bg-[#102231]"
      }`}
    >
      <span>{children}</span>
      <ArrowRight className="size-5 transition-transform group-hover:translate-x-1" />
    </button>
  );
}

function ShowroomHome({ onChoose, onCustom }: { onChoose: () => void; onCustom: () => void }) {
  const selectedCar = getCarCatalogEntry(game.selectedCarId);

  return (
    <div className="pointer-events-none fixed inset-0 z-20 overflow-hidden text-white">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_53%_45%,transparent_0%,rgba(2,8,14,0.08)_38%,rgba(2,8,14,0.72)_100%)]" />
      <div className="absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-[#02070d]/90 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-[#02070d]/95 to-transparent" />

      <header className="absolute inset-x-0 top-0 flex items-start justify-between px-5 py-5 sm:px-9 sm:py-7">
        <div>
          <div className="flex items-center gap-3 font-display text-sm font-bold tracking-[0.32em] text-cyan-200 uppercase">
            <span className="size-2 rounded-full bg-emerald-400 shadow-[0_0_14px_#4ade80]" />
            Apex Workshop
          </div>
          <p className="mt-2 font-display text-[0.65rem] tracking-[0.28em] text-white/45 uppercase">
            Horizon Highway / vehicle division
          </p>
        </div>
        <div className="hidden text-right sm:block">
          <p className="font-display text-[0.65rem] tracking-[0.25em] text-white/45 uppercase">Bay 04</p>
          <p className="mt-1 font-mono text-xs text-cyan-200/75">OPEN / LIVE BUILD</p>
        </div>
      </header>

      <div className="absolute left-5 top-1/2 max-w-sm -translate-y-1/2 sm:left-9">
        <p className="mb-3 font-display text-xs font-bold tracking-[0.35em] text-cyan-200 uppercase">
          Select your line
        </p>
        <h1 className="font-display text-5xl leading-[0.9] font-black tracking-[-0.03em] uppercase drop-shadow-2xl sm:text-7xl">
          Drive
          <br />
          beyond.
        </h1>
        <p className="mt-5 max-w-xs text-sm leading-6 text-white/65">
          Tune the build under the lights, then take it straight to the city loop.
        </p>
      </div>

      <div className="absolute right-5 bottom-24 flex w-[calc(100%-2.5rem)] flex-col items-end gap-3 sm:right-9 sm:bottom-28 sm:w-auto">
        <ShowroomButton onClick={onChoose}>Choose car</ShowroomButton>
        <ShowroomButton onClick={onCustom}>Custom</ShowroomButton>
        <ShowroomButton onClick={startDriving} accent>
          Start
        </ShowroomButton>
      </div>

      <div className="absolute inset-x-5 bottom-5 flex items-end justify-between sm:inset-x-9">
        <div className="hidden border-l-2 border-emerald-400/80 pl-3 sm:block">
          <p className="font-display text-[0.65rem] tracking-[0.2em] text-white/45 uppercase">Active build</p>
          <p className="mt-1 font-display text-xl font-bold tracking-wider uppercase">{selectedCar.name}</p>
          <p className="font-mono text-[0.65rem] text-cyan-200/70">{selectedCar.year}</p>
        </div>
        <p className="ml-auto font-display text-[0.62rem] tracking-[0.22em] text-white/40 uppercase">
          Drag to orbit / click to configure
        </p>
      </div>
    </div>
  );
}

function CarChooser({ onBack }: { onBack: () => void }) {
  const currentIndex = Math.max(
    0,
    CAR_CATALOG.findIndex((car) => car.id === game.selectedCarId),
  );
  const selectedCar = CAR_CATALOG[currentIndex]!;

  const move = (direction: -1 | 1) => {
    const nextIndex = (currentIndex + direction + CAR_CATALOG.length) % CAR_CATALOG.length;
    selectCar(CAR_CATALOG[nextIndex]!.id);
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-20 overflow-hidden text-white">
      <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(2,8,14,0.5),transparent_35%,rgba(2,8,14,0.95))]" />
      <div className="pointer-events-auto absolute inset-x-5 top-5 flex items-start justify-between sm:inset-x-9 sm:top-7">
        <div>
          <p className="font-display text-xs font-bold tracking-[0.32em] text-cyan-200 uppercase">Garage inventory</p>
          <h2 className="mt-2 font-display text-3xl font-black tracking-wide uppercase sm:text-5xl">Choose car</h2>
        </div>
        <button
          type="button"
          onClick={onBack}
          className="border border-white/25 bg-[#07111b]/90 px-4 py-2 font-display text-xs font-bold tracking-[0.2em] text-white uppercase transition hover:border-white/70 hover:bg-[#102231]"
        >
          Back
        </button>
      </div>

      <div className="pointer-events-auto absolute inset-x-4 bottom-4 sm:inset-x-9 sm:bottom-7">
        <div className="mx-auto flex max-w-5xl items-center gap-3 border border-white/20 bg-[#07111b]/92 p-3 shadow-2xl backdrop-blur-md sm:gap-5 sm:p-4">
          <button
            type="button"
            onClick={() => move(-1)}
            aria-label="Previous car"
            className="flex size-12 shrink-0 items-center justify-center border border-white/20 bg-white/5 text-cyan-200 transition hover:bg-cyan-200 hover:text-slate-950 active:scale-95"
          >
            <ArrowLeft className="size-5" />
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <p className="font-mono text-[0.65rem] tracking-[0.2em] text-cyan-200/75 uppercase">{selectedCar.year}</p>
                <h3 className="mt-1 truncate font-display text-2xl font-black tracking-wide uppercase sm:text-4xl">
                  {selectedCar.name}
                </h3>
              </div>
              <span className="font-mono text-xs text-emerald-300">{currentIndex + 1} / {CAR_CATALOG.length}</span>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 border-t border-white/10 pt-3 font-mono text-[0.62rem] tracking-wider text-white/60 uppercase sm:max-w-lg">
              <span><b className="block text-white/35">Drive</b>{selectedCar.drivetrain}</span>
              <span><b className="block text-white/35">Power</b>{selectedCar.power}</span>
              <span><b className="block text-white/35">Top speed</b>{selectedCar.topSpeed}</span>
            </div>
            <div className="mt-3 flex gap-1.5">
              {CAR_CATALOG.map((car) => (
                <button
                  key={car.id}
                  type="button"
                  aria-label={`Select ${car.name}`}
                  onClick={() => selectCar(car.id)}
                  className={`h-1.5 flex-1 transition-colors ${car.id === selectedCar.id ? "bg-emerald-400" : "bg-white/20 hover:bg-white/45"}`}
                />
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={() => move(1)}
            aria-label="Next car"
            className="flex size-12 shrink-0 items-center justify-center border border-white/20 bg-white/5 text-cyan-200 transition hover:bg-cyan-200 hover:text-slate-950 active:scale-95"
          >
            <ArrowRight className="size-5" />
          </button>
        </div>
      </div>
    </div>
  );
}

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
      <div className="pointer-events-none fixed inset-x-0 bottom-8 z-30 flex justify-center px-4">
        <div className="border border-emerald-400/40 bg-[#0c141d]/92 px-5 py-2.5 font-display text-sm font-bold tracking-[0.2em] text-emerald-300 uppercase shadow-xl">
          Entering Custom Garage…
        </div>
      </div>
    );
  }

  if (mode === "exiting") {
    return (
      <div className="pointer-events-none fixed inset-x-0 bottom-8 z-30 flex justify-center px-4">
        <div className="border border-amber-400/40 bg-[#0c141d]/92 px-5 py-2.5 font-display text-sm font-bold tracking-[0.2em] text-amber-300 uppercase shadow-xl">
          Rolling Out…
        </div>
      </div>
    );
  }

  if (mode === "showroom") {
    return (
      <ShowroomHome
        onChoose={() => setGarageMode("choosing")}
        onCustom={() => {
          game.garage.origin = "showroom";
          setGarageMode("customizing");
        }}
      />
    );
  }

  if (mode === "choosing") {
    return <CarChooser onBack={() => setGarageMode("showroom")} />;
  }

  if (mode !== "customizing") return null;

  const selectedCar = getCarCatalogEntry(game.selectedCarId);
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

  const handleBack = () => {
    if (game.garage.origin === "showroom") {
      setGarageMode("showroom");
    } else {
      setGarageMode("exiting");
    }
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-30 flex flex-col justify-between p-3 text-white sm:p-5">
      <div className="pointer-events-auto flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3 border border-white/20 bg-[#0c141d]/92 px-4 py-2.5 shadow-xl backdrop-blur-md">
          <Wrench className="size-5 text-emerald-400" />
          <div>
            <h2 className="font-display text-base font-extrabold tracking-widest uppercase">Custom Garage</h2>
            <p className="text-[0.7rem] text-white/60">Drag anywhere above to orbit around your {selectedCar.name}</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleWashRepair}
            data-control="repair-wash"
            className="flex items-center gap-2 border border-cyan-400/45 bg-[#0e2230]/95 px-3.5 py-2 font-display text-xs font-bold tracking-wider text-cyan-200 uppercase shadow-lg transition hover:bg-[#17384a] active:scale-95"
          >
            <Sparkles className="size-4 text-cyan-300" />
            {washedMsg ? "Showroom Clean!" : damage > 0.04 ? `Repair & Wash (${Math.round(damage * 100)}% wear)` : "Repair / Wash Car"}
          </button>
          <button
            type="button"
            onClick={handleBack}
            data-control="back-garage"
            className="flex items-center gap-2 border border-white/25 bg-[#07111b]/95 px-4 py-2 font-display text-xs font-extrabold tracking-wider text-white uppercase shadow-lg transition hover:bg-[#102231] active:scale-95"
          >
            <DoorOpen className="size-4" />
            Back
          </button>
        </div>
      </div>

      <div className="pointer-events-auto mx-auto w-full max-w-2xl border border-white/20 bg-[#0c141d]/94 p-3.5 shadow-2xl backdrop-blur-md sm:p-4">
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
                className={`flex items-center gap-1.5 px-3 py-1.5 font-display text-xs font-bold tracking-wider uppercase transition-colors ${tab === id ? "bg-amber-400 text-slate-950" : "bg-white/10 text-white/80 hover:bg-white/15"}`}
              >
                <Icon className="size-3.5" />
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={handleResetStock}
            className="px-2.5 py-1 font-display text-[0.65rem] font-semibold tracking-wider text-white/65 uppercase hover:bg-white/10"
          >
            Stock Setup
          </button>
        </div>

        {tab === "paint" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs font-semibold tracking-wider uppercase">
                <span>Body Color</span>
                <label className="flex cursor-pointer items-center gap-1.5 text-amber-300">
                  <span>Custom</span>
                  <input type="color" aria-label="Custom body paint color" value={custom.paintColor} onChange={(e) => update("paintColor", e.target.value)} className="h-6 w-8 cursor-pointer rounded border border-white/30 bg-transparent p-0" />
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
                    className={`h-7 rounded-lg border-2 transition-transform active:scale-95 ${custom.paintColor.toLowerCase() === p.hex.toLowerCase() ? "scale-105 border-amber-400 ring-2 ring-amber-400/40" : "border-white/25"}`}
                  />
                ))}
              </div>
            </div>
            <div className="flex flex-col justify-between gap-3">
              <div>
                <span className="mb-1.5 block text-xs font-semibold tracking-wider uppercase">Paint Finish</span>
                <div className="grid grid-cols-4 gap-1.5">
                  {FINISHES.map((f) => (
                    <button key={f.id} type="button" onClick={() => update("paintFinish", f.id)} className={`rounded-lg py-1.5 font-display text-[0.7rem] font-bold tracking-wider uppercase ${custom.paintFinish === f.id ? "bg-emerald-400 text-slate-950" : "bg-white/10 text-white/85 hover:bg-white/15"}`}>
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div className="mb-1 flex justify-between text-xs font-semibold tracking-wider uppercase"><span>Window Tint</span><span className="font-mono text-amber-300">{custom.windowTint}%</span></div>
                <input type="range" min={0} max={100} step={1} aria-label="Window tint percentage" value={custom.windowTint} onChange={(e) => update("windowTint", Number(e.target.value))} className="h-2 w-full cursor-pointer accent-amber-400" />
              </div>
            </div>
          </div>
        )}

        {tab === "stance" && (
          <div className="grid gap-3 sm:grid-cols-3">
            <RangeControl label="Ride Height" value={`${custom.rideHeight >= 0 ? "+" : ""}${Math.round(custom.rideHeight * 1000)} mm`} min={-0.07} max={0.14} step={0.005} inputValue={custom.rideHeight} onChange={(value) => update("rideHeight", value)} left="Slammed" right="Raised" />
            <RangeControl label="Wheel Camber" value={`-${custom.camberDeg.toFixed(1)}°`} min={0} max={12} step={0.5} inputValue={custom.camberDeg} onChange={(value) => update("camberDeg", value)} left="0° Stock" right="-12° Stance" />
            <RangeControl label="Wheel Offset" value={`+${Math.round(custom.wheelOffset * 1000)} mm`} min={0} max={0.14} step={0.005} inputValue={custom.wheelOffset} onChange={(value) => update("wheelOffset", value)} left="Flush" right="Wide Track" />
          </div>
        )}

        {tab === "perf" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <UpgradeControl label="Engine & Turbo Upgrade" value={custom.engineLevel} options={[{ lvl: 1, name: "Stock", sub: "180 km/h" }, { lvl: 2, name: "Sport Tune", sub: "216 km/h" }, { lvl: 3, name: "Twin-Turbo", sub: "260 km/h" }]} onChange={(value) => update("engineLevel", value as 1 | 2 | 3)} />
            <UpgradeControl label="Brake & Tire Package" value={custom.brakeLevel} options={[{ lvl: 1, name: "Stock", sub: "1.0× Grip" }, { lvl: 2, name: "Sport", sub: "1.3× Brake" }, { lvl: 3, name: "Ceramic", sub: "1.7× Brake" }]} onChange={(value) => update("brakeLevel", value as 1 | 2 | 3)} green />
          </div>
        )}
      </div>
    </div>
  );
}

function RangeControl({ label, value, min, max, step, inputValue, onChange, left, right }: { label: string; value: string; min: number; max: number; step: number; inputValue: number; onChange: (value: number) => void; left: string; right: string }) {
  return (
    <div>
      <div className="mb-1 flex justify-between text-xs font-semibold tracking-wider uppercase"><span>{label}</span><span className="font-mono text-amber-300">{value}</span></div>
      <input type="range" min={min} max={max} step={step} aria-label={label} value={inputValue} onChange={(e) => onChange(Number(e.target.value))} className="h-2 w-full cursor-pointer accent-amber-400" />
      <div className="mt-1 flex justify-between text-[0.65rem] text-white/55 uppercase"><span>{left}</span><span>{right}</span></div>
    </div>
  );
}

function UpgradeControl({ label, value, options, onChange, green = false }: { label: string; value: number; options: readonly { lvl: number; name: string; sub: string }[]; onChange: (value: number) => void; green?: boolean }) {
  return (
    <div>
      <span className="mb-1.5 block text-xs font-semibold tracking-wider uppercase">{label}</span>
      <div className="grid grid-cols-3 gap-2">
        {options.map((opt) => (
          <button key={opt.lvl} type="button" onClick={() => onChange(opt.lvl)} className={`rounded-xl border px-2 py-2 text-center transition-colors ${value === opt.lvl ? `${green ? "border-emerald-400 bg-emerald-400" : "border-amber-400 bg-amber-400"} text-slate-950` : "border-white/15 bg-white/10 text-white hover:bg-white/15"}`}>
            <div className="font-display text-xs font-extrabold uppercase">{opt.name}</div>
            <div className="text-[0.65rem] opacity-80">{opt.sub}</div>
          </button>
        ))}
      </div>
    </div>
  );
}
