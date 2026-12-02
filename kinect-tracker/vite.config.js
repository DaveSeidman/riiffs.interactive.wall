import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { defineConfig } from 'vite';
import { WebSocketServer } from 'ws';

const POSE_FEED_PORT = 8770;

// Relays the fused Kinect poses from /kinect.html to every /kinect-output.html (over the dev
// server's own WebSocket) and to non-browser consumers such as scripts/kinect-ndi.mjs on a plain
// WebSocket, ws://localhost:8770: JSON messages { type: 'poses', ... } and
// { type: 'output-settings', ... }. Output framing is relayed the same way, and the latest is kept
// so a newly connected output starts with it.
function kinectRelay() {
  return {
    name: 'kinect-relay',
    configureServer(server) {
      // output framing survives restarts: kept in public/kinect-output.json
      const outFile = resolve(server.config.publicDir, 'kinect-output.json');
      let outputSettings = null;
      try {
        if (existsSync(outFile)) outputSettings = JSON.parse(readFileSync(outFile, 'utf8'));
      } catch {}
      const storeOutput = (data) => {
        outputSettings = data;
        try {
          writeFileSync(outFile, `${JSON.stringify(data, null, 2)}\n`);
        } catch {}
      };
      const feed = new WebSocketServer({ port: POSE_FEED_PORT });
      feed.on('error', (e) => server.config.logger.warn(`kinect pose feed :${POSE_FEED_PORT}: ${e.message}`));
      feed.on('connection', (ws) => {
        if (outputSettings) ws.send(JSON.stringify({ type: 'output-settings', ...outputSettings }));
      });
      server.httpServer?.once('close', () => feed.close());
      const toFeed = (msg) => {
        const s = JSON.stringify(msg);
        for (const ws of feed.clients) if (ws.readyState === 1 && ws.bufferedAmount < 1e6) ws.send(s);
      };

      server.ws.on('kinect:poses', (data) => {
        server.ws.send('kinect:poses', data);
        toFeed({ type: 'poses', ...data });
      });
      server.ws.on('kinect:output-settings', (data) => {
        storeOutput(data);
        server.ws.send('kinect:output-settings', data);
        toFeed({ type: 'output-settings', ...data });
      });
      // a newly opened output page gets the saved framing; if none is saved yet, its own becomes it
      server.ws.on('kinect:output-hello', (data, client) => {
        if (outputSettings) client.send('kinect:output-settings', outputSettings);
        else if (data && Object.keys(data).length) {
          storeOutput(data);
          server.ws.send('kinect:output-settings', data);
          toFeed({ type: 'output-settings', ...data });
        }
      });

      // POST /__kinect/settings  -> writes public/kinect-settings.json ("save to project" on /kinect.html)
      // POST /__kinect/set       -> pushes a setting change into open /kinect.html pages, e.g.
      //   curl -d '{"cam":0,"values":{"pitch":30}}' localhost:5190/__kinect/set
      //   curl -d '{"global":{"poseModel":"heavy"}}' localhost:5190/__kinect/set
      // POST /__kinect/record   -> saves a tracking comparison to recordings/<date>-<label>.json
      const jsonPost = (handler) => (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          return res.end('POST only');
        }
        let body = '';
        req.on('data', (c) => {
          body += c;
          if (body.length > 1e6) req.destroy();
        });
        req.on('end', () => {
          try {
            res.end(handler(JSON.parse(body)) ?? 'ok');
          } catch (e) {
            res.statusCode = 400;
            res.end(e.message);
          }
        });
      };
      server.middlewares.use(
        '/__kinect/settings',
        jsonPost((data) => {
          if (!data || typeof data.global !== 'object') throw new Error('expected { global, cams }');
          writeFileSync(resolve(server.config.publicDir, 'kinect-settings.json'), `${JSON.stringify(data, null, 2)}\n`);
        }),
      );
      server.middlewares.use(
        '/__kinect/record',
        jsonPost((data) => {
          const dir = resolve(server.config.root, 'recordings');
          mkdirSync(dir, { recursive: true });
          const label = String(data.label ?? 'test').replace(/[^\w.-]+/g, '-').slice(0, 60) || 'test';
          const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
          const file = resolve(dir, `${stamp}-${label}.json`);
          writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
          return relative(server.config.root, file);
        }),
      );
      server.middlewares.use(
        '/__kinect/set',
        jsonPost((data) => server.ws.send('kinect:set', data)),
      );
    },
  };
}

export default defineConfig({
  plugins: [kinectRelay()],
  server: { port: 5190, strictPort: true },
  build: {
    rollupOptions: {
      input: { kinect: 'kinect.html', kinectOutput: 'kinect-output.html' },
    },
  },
});
