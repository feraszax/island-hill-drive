import { createFileRoute } from "@tanstack/react-router";
import { Game } from "@/game/Game";

// The home route ships no og:image, so serve-time hosting can inject the
// project's social preview (explicit og:image or latest screenshot).
export const Route = createFileRoute("/")({
  // The game draws with WebGL, which only exists in the browser.
  ssr: false,
  head: () => ({
    meta: [
      { title: "Island Drive — 3D Porsche driving game" },
      {
        name: "description",
        content:
          "Drive a Porsche 911 across a grassy island in your browser. Keyboard and touch controls.",
      },
      { property: "og:title", content: "Island Drive — 3D Porsche driving game" },
      {
        property: "og:description",
        content: "Drive a Porsche 911 across a grassy island in your browser.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Game,
});
