import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight, ChevronUp, ChevronDown } from "lucide-react";
import { game } from "../store";

type Control = keyof typeof game.touch;

function HoldButton({
  control,
  label,
  className = "",
  children,
}: {
  control: Control;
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

/** On-screen gas, brake/reverse and steering for phones and tablets. */
export function TouchControls() {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 hidden items-end justify-between px-5 pb-[calc(5.5rem+env(safe-area-inset-bottom))] pointer-coarse:flex max-md:flex">
      <div className="flex gap-3">
        <HoldButton control="left" label="Steer left" className="size-[4.5rem]">
          <ChevronLeft className="size-10" />
        </HoldButton>
        <HoldButton control="right" label="Steer right" className="size-[4.5rem]">
          <ChevronRight className="size-10" />
        </HoldButton>
      </div>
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
