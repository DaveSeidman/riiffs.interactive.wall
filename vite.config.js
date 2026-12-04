import { defineConfig, loadEnv } from "vite";
import { resolve } from "node:path";
import { wallCues } from "./scripts/wall-cues.mjs";
import { wallSettings } from "./scripts/wall-settings.mjs";

// OBS and Chrome are separate browsers. Share the live diagnostic overlay
// setting through the wall server so either output can be the control surface.
function kinectOverlayControls(settings) {
  return {
    name: "lunar-kinect-overlay-controls",
    configureServer(server) {
      server.ws.on("lunar:skeletons:get", (_message, client) => {
        const visible = settings.get("skeletons");
        if (visible !== undefined) client.send("lunar:skeletons", visible);
      });
      server.ws.on("lunar:skeletons:set", (next) => {
        if (typeof next !== "boolean") return;
        try {
          settings.set("skeletons", next);
        } catch (error) {
          server.config.logger.error(`Could not save skeleton visibility: ${error.message}`);
        }
        server.ws.send("lunar:skeletons", next);
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const cueEnv = loadEnv(mode, process.cwd(), "LUNAR_CUE_");
  const settingsFile = resolve(cueEnv.LUNAR_CUE_STATE_FILE ?? ".lunar-wall-settings.local.json");
  const settings = wallSettings(settingsFile);
  return {
    plugins: [kinectOverlayControls(settings), wallCues({
      token: cueEnv.LUNAR_CUE_TOKEN,
      host: cueEnv.LUNAR_CUE_HOST,
      port: cueEnv.LUNAR_CUE_PORT ? Number(cueEnv.LUNAR_CUE_PORT) : undefined,
      settings,
    })],
    base: process.env.GITHUB_PAGES ? "/riiffs.interactive.wall/" : "/",
    server: {
      port: 8081,
      strictPort: true,
      watch: { ignored: [settingsFile, `${settingsFile}.*.tmp`] },
    },
    build: {
      rollupOptions: {
        input: {
          experience: resolve("index.html"),
          bottleLab: resolve("bottle-lab/index.html"),
          tracker: resolve("tracker.html"),
          kinect: resolve("kinect.html"),
        },
      },
    },
  };
});
