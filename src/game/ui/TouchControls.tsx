import { useRef, type PointerEvent, type ReactNode } from "react";
import { ChevronUp, ChevronDown } from "lucide-react";
import { game } from "../store";

type Pedal = "gas" | "brake";

/** How far the wheel turns each way, in degrees; full lock sits at this angle. */
const WHEEL_LOCK = 120;

function HoldButton({
  control,
  label,
  className = "",
  children,
}: {
  control: Pedal;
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
      className={`pointer-events-auto flex touch-none select-none items-center justify-center rounded-full border border-hud-foreground/25 bg-hud/55 text-hud-foreground backdrop-blur-sm transition-transform active:scale-95 active:bg-hud-accent active:text-hud ${className}`}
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
        // Shortest way round, so crossing the left edge does not jump a full turn.
        const delta = ((now - d.last + 540) % 360) - 180;
        d.last = now;
        show(Math.min(WHEEL_LOCK, Math.max(-WHEEL_LOCK, d.angle + delta)), false);
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onContextMenu={(e) => e.preventDefault()}
      className="pointer-events-auto size-36 touch-none rounded-full bg-hud/40 text-hud-foreground backdrop-blur-sm select-none"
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

/** On-screen steering wheel, gas and brake/reverse for phones and tablets. */
export function TouchControls() {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 hidden items-end justify-between px-5 pb-[calc(4.5rem+env(safe-area-inset-bottom))] pointer-coarse:flex max-md:flex">
      <SteeringWheel />
      <div className="flex items-end gap-3">
        <HoldButton control="brake" label="Brake / reverse" className="size-[4.5rem] flex-col">
          <ChevronDown className="size-7" />
          <span className="font-display text-[0.65rem] font-semibold tracking-widest uppercase">
            Brake
          </span>
        </HoldButton>
        <HoldButton control="gas" label="Gas" className="size-24 flex-col">
          <ChevronUp className="size-9" />
          <span className="font-display text-xs font-semibold tracking-widest uppercase">Gas</span>
        </HoldButton>
      </div>
    </div>
  );
}
