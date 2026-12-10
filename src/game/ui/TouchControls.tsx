import { useRef, type PointerEvent, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
} from "lucide-react";
import { game, toggleBlinker, type SteeringMode } from "../store";

type HoldControl = "gas" | "brake" | "steerLeft" | "steerRight" | "handbrake";

/** How far the wheel turns each way, in degrees; full lock sits at this angle. */
const WHEEL_LOCK = 120;

function HoldButton({
  control,
  label,
  className = "",
  children,
}: {
  control: HoldControl;
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const set = (held: boolean) => {
    game.touch[control] = held;
  };
  return (
    <button
      type="button"
      aria-label={label}
      data-control={control}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        set(true);
      }}
      onPointerUp={() => set(false)}
      onPointerCancel={() => set(false)}
      onLostPointerCapture={() => set(false)}
      onContextMenu={(e) => e.preventDefault()}
      className={`pointer-events-auto flex touch-none select-none items-center justify-center rounded-full border border-hud-foreground/25 bg-hud/80 text-hud-foreground transition-transform active:scale-95 active:bg-hud-accent active:text-hud ${className}`}
    >
      {children}
    </button>
  );
}

/** A wheel the thumb drags round; it springs back to centre on release. */
function SteeringWheel() {
  const art = useRef<SVGSVGElement>(null);
  const drag = useRef({ pointer: -1, last: 0, angle: 0 });

  const pointerAngle = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return (
      (Math.atan2(e.clientY - (box.top + box.height / 2), e.clientX - (box.left + box.width / 2)) *
        180) /
      Math.PI
    );
  };
  const show = (angle: number, spring: boolean) => {
    drag.current.angle = angle;
    game.touch.steer = angle / WHEEL_LOCK;
    if (!art.current) return;
    art.current.style.transition = spring ? "transform 180ms ease-out" : "none";
    art.current.style.transform = `rotate(${angle}deg)`;
  };
  const release = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== drag.current.pointer) return;
    drag.current.pointer = -1;
    show(0, true);
  };

  return (
    <div
      role="slider"
      aria-label="Steering wheel"
      aria-valuemin={-1}
      aria-valuemax={1}
      aria-valuenow={0}
      data-control="wheel"
      onPointerDown={(e) => {
        if (drag.current.pointer !== -1) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current.pointer = e.pointerId;
        drag.current.last = pointerAngle(e);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (e.pointerId !== d.pointer) return;
        const now = pointerAngle(e);
        const delta = ((now - d.last + 540) % 360) - 180;
        d.last = now;
        show(Math.min(WHEEL_LOCK, Math.max(-WHEEL_LOCK, d.angle + delta)), false);
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onContextMenu={(e) => e.preventDefault()}
      className="pointer-events-auto size-32 touch-none rounded-full border border-hud-foreground/20 bg-hud/75 text-hud-foreground select-none sm:size-36"
    >
      <svg ref={art} viewBox="0 0 100 100" className="size-full" aria-hidden="true">
        <circle cx="50" cy="50" r="43" fill="none" stroke="currentColor" strokeWidth="9" />
        <path
          d="M9 50 H38 M62 50 H91 M50 62 V91"
          stroke="currentColor"
          strokeWidth="8"
          strokeLinecap="round"
        />
        <circle cx="50" cy="50" r="13" fill="currentColor" />
        <path d="M45 7 H55" className="stroke-hud-accent" strokeWidth="9" strokeLinecap="round" />
      </svg>
    </div>
  );
}

/** Pro mobile racing controls: Turn signals, Wheel or Arrow steering, DRIFT handbrake, Brake & Gas pedals. */
export function TouchControls({ steeringMode }: { steeringMode: SteeringMode }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between px-4 pb-[calc(2.5rem+env(safe-area-inset-bottom))] sm:px-6 sm:pb-[calc(3rem+env(safe-area-inset-bottom))]">
      {/* Left cluster: Turn Signals above Steering Mode (Wheel or Left/Right Arrows) */}
      <div className="flex flex-col items-start gap-2.5">
        <div className="flex items-center gap-2.5">
          <button
            ref={(el) => {
              game.blinkerLeftBtnEl = el;
            }}
            type="button"
            aria-label="Left turn signal"
            data-control="blinker-left"
            onClick={() => toggleBlinker("left")}
            className="pointer-events-auto flex size-11 touch-none items-center justify-center rounded-full border border-hud-foreground/25 bg-hud/80 text-hud-foreground transition-colors active:scale-95 data-[active=true]:border-amber-400/70 data-[lit=true]:bg-amber-500 data-[lit=true]:text-hud"
          >
            <ArrowLeft className="size-5" />
          </button>
          <button
            ref={(el) => {
              game.blinkerRightBtnEl = el;
            }}
            type="button"
            aria-label="Right turn signal"
            data-control="blinker-right"
            onClick={() => toggleBlinker("right")}
            className="pointer-events-auto flex size-11 touch-none items-center justify-center rounded-full border border-hud-foreground/25 bg-hud/80 text-hud-foreground transition-colors active:scale-95 data-[active=true]:border-amber-400/70 data-[lit=true]:bg-amber-500 data-[lit=true]:text-hud"
          >
            <ArrowRight className="size-5" />
          </button>
        </div>

        {steeringMode === "wheel" ? (
          <SteeringWheel />
        ) : (
          <div className="flex items-center gap-3">
            <HoldButton control="steerLeft" label="Steer left" className="size-[4.5rem] sm:size-20">
              <ChevronLeft className="size-9" />
            </HoldButton>
            <HoldButton
              control="steerRight"
              label="Steer right"
              className="size-[4.5rem] sm:size-20"
            >
              <ChevronRight className="size-9" />
            </HoldButton>
          </div>
        )}
      </div>

      {/* Right cluster: DRIFT / Handbrake button above Brake & Gas pedals */}
      <div className="flex flex-col items-end gap-2.5">
        <HoldButton
          control="handbrake"
          label="Drift / Handbrake"
          className="h-11 w-28 rounded-full border-amber-400/60 bg-hud/85 font-display text-sm font-bold tracking-[0.2em] text-amber-300 uppercase active:bg-amber-400 active:text-hud"
        >
          DRIFT
        </HoldButton>
        <div className="flex items-end gap-3">
          <HoldButton
            control="brake"
            label="Brake / reverse"
            className="size-[4.25rem] flex-col sm:size-[4.5rem]"
          >
            <ChevronDown className="size-6 sm:size-7" />
            <span className="font-display text-[0.65rem] font-semibold tracking-widest uppercase">
              Brake
            </span>
          </HoldButton>
          <HoldButton
            control="gas"
            label="Gas"
            className="h-24 w-20 flex-col rounded-2xl sm:h-28 sm:w-22"
          >
            <ChevronUp className="size-8 sm:size-9" />
            <span className="font-display text-xs font-semibold tracking-widest uppercase">
              Gas
            </span>
          </HoldButton>
        </div>
      </div>
    </div>
  );
}
