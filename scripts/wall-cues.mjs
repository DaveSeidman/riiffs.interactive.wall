import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";

export function wallCues({ token, host = "0.0.0.0", port = 8781, settings }) {
  return {
    name: "lunar-wall-cues",
    configureServer(vite) {
      const cue = mode => {
        if (mode !== "pulse" && mode !== "blush") return;
        try {
          settings.set("mode", mode);
        } catch (error) {
          vite.config.logger.error(`Could not save wall mode: ${error.message}`);
        }
        vite.ws.send("lunar:mode-cue", mode);
      };
      vite.ws.on("lunar:mode-cue:get", (_message, client) => {
        const lastCue = settings.get("mode");
        if (lastCue) client.send("lunar:mode-cue", lastCue);
      });
      vite.ws.on("lunar:mode-cue:set", cue);
      if (!token) return;

      const controls = readFileSync(new URL("./wall-controls.html", import.meta.url));
      const expected = Buffer.from(`Bearer ${token}`);
      const server = createServer({ requestTimeout: 5000, headersTimeout: 5000 }, (req, res) => {
        if ((req.method === "GET" || req.method === "HEAD") && req.url === "/") {
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
          res.end(controls);
          return;
        }
        const mode = { "/cue/pulse": "pulse", "/cue/blush": "blush" }[req.url];
        if (mode !== "pulse" && mode !== "blush") {
          res.writeHead(404).end();
          return;
        }
        if (req.method !== "GET" && req.method !== "POST") {
          res.writeHead(405, { Allow: "GET, POST" }).end();
          return;
        }
        if (req.method === "POST") {
          const supplied = Buffer.from(req.headers.authorization ?? "");
          if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
            res.writeHead(401).end();
            return;
          }
        }
        cue(mode);
        res.writeHead(202, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ mode }));
      });
      server.on("error", error => vite.config.logger.error(`Lunar cue receiver: ${error.message}`));
      vite.httpServer?.once("listening", () => {
        server.listen(port, host, () => vite.config.logger.info(`Lunar cue receiver listening on port ${port}`));
      });
      vite.httpServer?.once("close", () => server.close());
    },
  };
}
