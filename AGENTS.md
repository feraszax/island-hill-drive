<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Game architecture

- Driving rules live in `src/game/sim/` as plain TypeScript with no React or three.js imports; the scene only draws their state. Why: handling and collision stay unit-testable (`src/test/car-sim.test.ts`).
- Terrain collision reads a height grid rasterized from the island model's own triangles at load (`sim/heightfield.ts`), never a separate collider. Why: drawn ground and driven ground cannot drift apart.
- Per-frame state (car, held keys, touch buttons) lives in the plain `game` object in `src/game/store.ts`, and one `useFrame` in `scene/Player.tsx` steps input, sim, car pose, camera and HUD in that order. Why: no React re-render per frame and a fixed update order.
- Car convention: forward is +Z at yaw 0, steer +1 is right; keyboard and the touch steering wheel (analog -1..1) merge in `readInput`. Why: one sign convention for every input source.
- Models are hosted as CDN assets (`src/assets/models/*.asset.json`), meshopt-compressed with node names kept; axles are found by node name in `Player.tsx`. Why: small downloads without losing the parts the game animates.
- The car model ships each axle as meshes shared by both sides; `buildWheels` in `Player.tsx` splits them into four wheels, each a steer group holding a spin group whose X is the axle, and parts off the hub (calipers) stay out of the spin group. Why: spinning the shared axle node makes the wheels wobble.
- Camera view (inside/outside flag and the drag offset) lives in `game.view`, changed only through `dragView` and `setInsideView` in `store.ts`; the rig in `Player.tsx` reads it. Why: one place clamps the look limits for mouse, touch and keys.
- Dev-only `window.__game` exposes `car`, `view`, `ground(x,z)` and `sim(seconds, input)`; the page sets `data-scene-ready` after the first real frames. Why: the sandbox browser renders too slowly to check driving in real time.
