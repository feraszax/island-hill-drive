import { useCallback, useEffect, useRef, useState } from "react";
import { MapPin, Navigation, Wrench, X } from "lucide-react";
import { clearGpsWaypoint, game, setGpsWaypoint } from "../store";

const RADAR_SIZE = 128;
const RADAR_WORLD_RADIUS = 195;
const FULL_WORLD_HALF_X = 435;
const FULL_WORLD_HALF_Z = 515;

function drawWrenchBadge(ctx: CanvasRenderingContext2D, x: number, y: number, r = 9) {
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = "#16a34a";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#f0fdf4";
  ctx.stroke();

  // Simple crisp wrench silhouette inside badge
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 2.1;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(-3.2, 3.2);
  ctx.lineTo(2.4, -2.4);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(3.1, -3.1, 2.2, 0.4, Math.PI * 1.75);
  ctx.stroke();
  ctx.restore();
}

export function Minimap() {
  const radarRef = useRef<HTMLCanvasElement>(null);
  const fullMapRef = useRef<HTMLCanvasElement>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const [, setGpsTick] = useState(0);

  // Keyboard shortcut 'M' to toggle full map, Escape to close
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (game.garage.mode !== "driving") return;
      if (e.code === "KeyM" && !e.repeat) {
        setMapOpen((v) => !v);
      } else if (e.code === "Escape") {
        setMapOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Live 60fps circular radar canvas loop (zero React re-renders)
  useEffect(() => {
    let raf = 0;
    const renderRadar = () => {
      raf = requestAnimationFrame(renderRadar);
      const canvas = radarRef.current;
      const graph = game.roadGraph;
      const car = game.car;
      if (!canvas || !graph || !car) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetPx = Math.round(RADAR_SIZE * dpr);
      if (canvas.width !== targetPx || canvas.height !== targetPx) {
        canvas.width = targetPx;
        canvas.height = targetPx;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const cx = RADAR_SIZE * 0.5;
      const cy = RADAR_SIZE * 0.5;
      const rad = RADAR_SIZE * 0.5 - 2;
      const scale = rad / RADAR_WORLD_RADIUS;

      ctx.clearRect(0, 0, RADAR_SIZE, RADAR_SIZE);

      // Circular radar mask
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.clip();

      ctx.fillStyle = "#0b131b";
      ctx.fillRect(0, 0, RADAR_SIZE, RADAR_SIZE);

      // Subtle radar range ring
      ctx.strokeStyle = "rgba(148, 163, 184, 0.14)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, rad * 0.52, 0, Math.PI * 2);
      ctx.stroke();

      const sinY = Math.sin(car.yaw);
      const cosY = Math.cos(car.yaw);
      const toRadar = (wx: number, wz: number): [number, number] => {
        const dx = wx - car.x;
        const dz = wz - car.z;
        const fwd = dx * sinY + dz * cosY;
        const right = -dx * cosY + dz * sinY;
        return [cx + right * scale, cy - fwd * scale];
      };

      // City grid streets
      ctx.strokeStyle = "#475569";
      ctx.lineWidth = 4;
      ctx.lineCap = "round";
      for (const st of graph.streets) {
        const [x0, y0] = toRadar(st.x0, st.z0);
        const [x1, y1] = toRadar(st.x1, st.z1);
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      }

      // Central roundabout circle
      const [rbx, rby] = toRadar(0, 0);
      ctx.beginPath();
      ctx.arc(rbx, rby, 19 * scale, 0, Math.PI * 2);
      ctx.lineWidth = 4.5;
      ctx.stroke();

      // Main curving highway loop
      ctx.strokeStyle = "#64748b";
      ctx.lineWidth = 6.5;
      ctx.lineJoin = "round";
      ctx.beginPath();
      graph.highwayLoop.forEach((pt, idx) => {
        const [px, py] = toRadar(pt.x, pt.z);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.stroke();

      // Active GPS route ribbon on radar
      if (game.gps.route.length >= 2) {
        ctx.strokeStyle = "#22d3ee";
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        game.gps.route.forEach((pt, idx) => {
          const [px, py] = toRadar(pt.x, pt.z);
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.stroke();
      }

      // Garage wrench icon (clamped cleanly inside radar rim if out of range)
      const [gxRaw, gyRaw] = toRadar(graph.garage.triggerX, graph.garage.triggerZ);
      const gDist = Math.hypot(gxRaw - cx, gyRaw - cy);
      const maxEdge = rad - 10;
      const gx = gDist > maxEdge ? cx + ((gxRaw - cx) / gDist) * maxEdge : gxRaw;
      const gy = gDist > maxEdge ? cy + ((gyRaw - cy) / gDist) * maxEdge : gyRaw;
      drawWrenchBadge(ctx, gx, gy, 8.5);

      // Waypoint pin if active
      if (game.gps.target) {
        const [txRaw, tyRaw] = toRadar(game.gps.target.x, game.gps.target.z);
        const tDist = Math.hypot(txRaw - cx, tyRaw - cy);
        const tx = tDist > maxEdge ? cx + ((txRaw - cx) / tDist) * maxEdge : txRaw;
        const ty = tDist > maxEdge ? cy + ((tyRaw - cy) / tDist) * maxEdge : tyRaw;
        ctx.beginPath();
        ctx.arc(tx, ty, 5, 0, Math.PI * 2);
        ctx.fillStyle = "#22d3ee";
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = "#ffffff";
        ctx.stroke();
      }

      // Player Porsche arrow at center pointing UP
      ctx.save();
      ctx.translate(cx, cy);
      ctx.beginPath();
      ctx.moveTo(0, -8);
      ctx.lineTo(6, 7);
      ctx.lineTo(0, 3.5);
      ctx.lineTo(-6, 7);
      ctx.closePath();
      ctx.fillStyle = "#f59e0b";
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();
      ctx.restore();

      ctx.restore();
    };

    raf = requestAnimationFrame(renderRadar);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Full clickable map canvas redraw loop while modal is open
  useEffect(() => {
    if (!mapOpen) return;
    let raf = 0;

    const drawFull = () => {
      raf = requestAnimationFrame(drawFull);
      const canvas = fullMapRef.current;
      const graph = game.roadGraph;
      const car = game.car;
      if (!canvas || !graph) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const cssW = canvas.clientWidth || 520;
      const cssH = canvas.clientHeight || 560;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const scale = Math.min(cssW / (FULL_WORLD_HALF_X * 2), cssH / (FULL_WORLD_HALF_Z * 2));
      const cx = cssW * 0.5;
      const cy = cssH * 0.5;
      // Top-down map with +Z UP and driver's right (-X) on RIGHT
      const toMap = (wx: number, wz: number): [number, number] => [
        cx - wx * scale,
        cy - wz * scale,
      ];

      ctx.fillStyle = "#0a141d";
      ctx.fillRect(0, 0, cssW, cssH);

      // Subtle green interior island fill
      ctx.fillStyle = "rgba(63, 102, 46, 0.28)";
      ctx.beginPath();
      graph.highwayLoop.forEach((pt, idx) => {
        const [px, py] = toMap(pt.x, pt.z);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.fill();

      // City parking lots
      ctx.fillStyle = "#334155";
      for (const [lx, lz] of [
        [-68, 108],
        [68, -108],
        [-68, -108],
        [68, 108],
      ] as [number, number][]) {
        const [px, py] = toMap(lx, lz);
        ctx.fillRect(px - 24 * scale, py - 19 * scale, 48 * scale, 38 * scale);
      }

      // City streets
      ctx.strokeStyle = "#475569";
      ctx.lineWidth = Math.max(4, 14 * scale);
      ctx.lineCap = "round";
      for (const st of graph.streets) {
        const [x0, y0] = toMap(st.x0, st.z0);
        const [x1, y1] = toMap(st.x1, st.z1);
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      }

      // Roundabout ring
      const [rbx, rby] = toMap(0, 0);
      ctx.beginPath();
      ctx.arc(rbx, rby, 19 * scale, 0, Math.PI * 2);
      ctx.lineWidth = Math.max(5, 13 * scale);
      ctx.stroke();

      // Main curving highway loop
      ctx.strokeStyle = "#94a3b8";
      ctx.lineWidth = Math.max(6, 20 * scale);
      ctx.lineJoin = "round";
      ctx.beginPath();
      graph.highwayLoop.forEach((pt, idx) => {
        const [px, py] = toMap(pt.x, pt.z);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.stroke();

      // GPS Route line
      if (game.gps.route.length >= 2) {
        ctx.strokeStyle = "#22d3ee";
        ctx.lineWidth = 4;
        ctx.beginPath();
        game.gps.route.forEach((pt, idx) => {
          const [px, py] = toMap(pt.x, pt.z);
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.stroke();
      }

      // Garage wrench pin + label
      const [gx, gy] = toMap(graph.garage.triggerX, graph.garage.triggerZ);
      drawWrenchBadge(ctx, gx, gy, 11);
      ctx.fillStyle = "#86efac";
      ctx.font = "bold 11px sans-serif";
      ctx.textAlign = "left";
      ctx.fillText("CUSTOM GARAGE", gx + 14, gy + 4);

      // Selected GPS target marker
      if (game.gps.target) {
        const [tx, ty] = toMap(game.gps.target.x, game.gps.target.z);
        ctx.beginPath();
        ctx.arc(tx, ty, 7, 0, Math.PI * 2);
        ctx.fillStyle = "#22d3ee";
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = "#ffffff";
        ctx.stroke();
      }

      // Live Porsche arrow
      if (car) {
        const [px, py] = toMap(car.x, car.z);
        ctx.save();
        ctx.translate(px, py);
        // Since +Z is UP and -X is RIGHT, +yaw turns toward +X (LEFT on canvas, i.e. -angle)
        ctx.rotate(-car.yaw);
        ctx.beginPath();
        ctx.moveTo(0, -10);
        ctx.lineTo(7, 8);
        ctx.lineTo(0, 4);
        ctx.lineTo(-7, 8);
        ctx.closePath();
        ctx.fillStyle = "#f59e0b";
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = "#ffffff";
        ctx.stroke();
        ctx.restore();
      }
    };

    raf = requestAnimationFrame(drawFull);
    return () => cancelAnimationFrame(raf);
  }, [mapOpen]);

  const handleMapClick = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = fullMapRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const scale = Math.min(
      rect.width / (FULL_WORLD_HALF_X * 2),
      rect.height / (FULL_WORLD_HALF_Z * 2),
    );
    const lx = e.clientX - rect.left - rect.width * 0.5;
    const ly = e.clientY - rect.top - rect.height * 0.5;
    const wx = -lx / scale;
    const wz = -ly / scale;
    setGpsWaypoint(wx, wz, "Waypoint");
    setGpsTick((t) => t + 1);
  }, []);

  const routeToGarage = useCallback(() => {
    const g = game.roadGraph?.garage;
    if (!g) return;
    setGpsWaypoint(g.triggerX, g.triggerZ, "Custom Garage");
    setGpsTick((t) => t + 1);
  }, []);

  const handleClear = useCallback(() => {
    clearGpsWaypoint();
    setGpsTick((t) => t + 1);
  }, []);

  return (
    <>
      {/* Top-left clickable circular radar minimap */}
      <div className="pointer-events-auto flex flex-col items-center gap-1.5">
        <button
          type="button"
          onClick={() => setMapOpen(true)}
          aria-label="Open GPS world map"
          data-control="minimap"
          className="relative size-28 overflow-hidden rounded-full border-2 border-hud-foreground/35 bg-[#0b131b] shadow-xl transition-transform active:scale-95 sm:size-32"
        >
          <canvas ref={radarRef} className="size-full block" />
          <span className="absolute bottom-1.5 left-1/2 -translate-x-1/2 rounded-full bg-black/75 px-2 py-0.5 font-display text-[0.55rem] font-bold tracking-widest text-hud-foreground/90 uppercase">
            Map · M
          </span>
        </button>

        {/* Compact GPS distance chip */}
        <div
          ref={(el) => {
            game.gpsDistEl = el;
          }}
          className="min-h-4 rounded-full bg-cyan-500/90 px-2.5 py-0.5 font-display text-[0.65rem] font-extrabold tracking-wider text-slate-950 uppercase shadow empty:hidden"
        />
      </div>

      {/* Full Clickable GPS Map Overlay */}
      {mapOpen && (
        <div
          className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-[#060b11]/90 p-4"
          onClick={() => setMapOpen(false)}
        >
          <div
            className="flex w-full max-w-2xl flex-col gap-3 rounded-2xl border border-hud-foreground/20 bg-[#0d1722] p-4 text-hud-foreground shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Navigation className="size-5 text-cyan-400" />
                <div>
                  <h2 className="font-display text-lg font-bold tracking-wider uppercase">
                    GPS Navigation Map
                  </h2>
                  <p className="text-xs text-hud-foreground/70">
                    Tap anywhere on the map to set a glowing road route
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMapOpen(false)}
                aria-label="Close GPS map"
                className="flex size-9 items-center justify-center rounded-full border border-hud-foreground/20 bg-white/10 hover:bg-white/20"
              >
                <X className="size-5" />
              </button>
            </div>

            <div className="relative flex items-center justify-center overflow-hidden rounded-xl border border-hud-foreground/15 bg-[#0a141d]">
              <canvas
                ref={fullMapRef}
                onClick={handleMapClick}
                className="aspect-[5/6] max-h-[60vh] w-full cursor-crosshair sm:aspect-[1/1]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={routeToGarage}
                  className="flex items-center gap-2 rounded-xl bg-emerald-500 px-3.5 py-2 font-display text-xs font-bold tracking-wider text-slate-950 uppercase active:scale-95"
                >
                  <Wrench className="size-4" />
                  Route to Garage
                </button>
                <button
                  type="button"
                  onClick={handleClear}
                  disabled={!game.gps.target}
                  className="flex items-center gap-1.5 rounded-xl border border-hud-foreground/20 bg-white/10 px-3.5 py-2 font-display text-xs font-semibold tracking-wider uppercase disabled:opacity-40"
                >
                  <MapPin className="size-4 text-cyan-400" />
                  Clear GPS
                </button>
              </div>
              <button
                type="button"
                onClick={() => setMapOpen(false)}
                className="rounded-xl bg-amber-400 px-4 py-2 font-display text-xs font-extrabold tracking-wider text-slate-950 uppercase active:scale-95"
              >
                Drive
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
