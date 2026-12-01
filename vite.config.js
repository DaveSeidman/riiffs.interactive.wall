import { defineConfig, loadEnv } from "vite";
import { resolve } from "node:path";
import { wallCues } from "./scripts/wall-cues.mjs";

// OBS and Chrome are separate browsers. Share the live diagnostic overlay
// setting through the wall server so either output can be the control surface.
function kinectOverlayControls() {
  return {
    name: "lunar-kinect-overlay-controls",
    configureServer(server) {
      let visible;
      server.ws.on("lunar:skeletons:get", (_message, client) => {
        if (visible !== undefined) client.send("lunar:skeletons", visible);
      });
      server.ws.on("lunar:skeletons:set", (next) => {
        if (typeof next !== "boolean") return;
        visible = next;
        server.ws.send("lunar:skeletons", visible);
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const cueEnv = loadEnv(mode, process.cwd(), "LUNAR_CUE_");
  return {
    plugins: [kinectOverlayControls(), wallCues({
      token: cueEnv.LUNAR_CUE_TOKEN,
      host: cueEnv.LUNAR_CUE_HOST,
      port: cueEnv.LUNAR_CUE_PORT ? Number(cueEnv.LUNAR_CUE_PORT) : undefined,
    })],
    base: process.env.GITHUB_PAGES ? "/riiffs.interactive.wall/" : "/",
    server: {
      port: 8081,
      strictPort: true,
    },
    build: {
      rollupOptions: {
        input: {
          experience: resolve("index.html"),
          tracker: resolve("tracker.html"),
          kinect: resolve("kinect.html"),
        },
      },
    },
  };
});
