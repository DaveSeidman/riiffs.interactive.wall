// Runs native/build/kinect-bridge and relays its frames to browsers over WebSocket.
//   npm run kinect [-- --pipeline cl --port 8765]
// Extra args are passed through to the bridge. Restarts the bridge if it exits (e.g. unplugged)
// or stops sending frames (a USB hiccup can leave it open but silent).
// Slow clients skip frames instead of queueing them.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const BRIDGE = fileURLToPath(new URL('../native/build/kinect-bridge', import.meta.url));
const args = process.argv.slice(2);
const portIdx = args.indexOf('--port');
const PORT = portIdx >= 0 ? Number(args.splice(portIdx, 2)[1]) : 8765;
const CMD = /^exposure (auto( -?[\d.]+)?|semi [\d.]+|manual [\d.]+ [\d.]+)$/; // commands browsers may send
const MAX_BUFFERED = 4 * 1024 * 1024; // ~3 frames
const STALL_MS = 5000; // restart a bridge that has sent nothing for this long

if (!existsSync(BRIDGE)) {
  console.error(`Missing ${BRIDGE}\nBuild it first:  npm run kinect:build`);
  process.exit(1);
}

let info = null;
let child = null;
let stopping = false;
let frames = 0;
let dropped = 0;
let lastData = 0;
let retryMs = 1000; // doubles per failed start, up to 15 s

const wss = new WebSocketServer({ port: PORT });
wss.on('connection', (ws) => {
  if (info) ws.send(info);
  console.log(`client connected (${wss.clients.size})`);
  ws.on('message', (m, isBinary) => {
    const line = m.toString().trim();
    if (!isBinary && CMD.test(line)) child?.stdin.write(`${line}\n`);
  });
  ws.on('close', () => console.log(`client disconnected (${wss.clients.size})`));
});
console.log(`kinect relay on ws://localhost:${PORT}`);

function broadcast(payload) {
  if (payload[0] === 0x4a /* J */) {
    info = payload.subarray(1).toString('utf8');
    for (const ws of wss.clients) ws.send(info);
    return;
  }
  frames++;
  lastData = Date.now();
  for (const ws of wss.clients) {
    if (ws.readyState !== 1) continue;
    if (ws.bufferedAmount > MAX_BUFFERED) dropped++;
    else ws.send(payload, { binary: true });
  }
}

function start() {
  child = spawn(BRIDGE, args, { stdio: ['pipe', 'pipe', 'inherit'] });
  lastData = Date.now() + 5000; // opening the device takes a few seconds
  child.stdin.on('error', () => {}); // bridge gone; it gets restarted below
  let buf = Buffer.alloc(0);
  child.stdout.on('data', (chunk) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    while (buf.length >= 4) {
      const len = buf.readUInt32LE(0);
      if (buf.length < 4 + len) break;
      broadcast(buf.subarray(4, 4 + len));
      buf = buf.subarray(4 + len);
    }
  });
  const startedAt = Date.now();
  child.on('exit', (code, sig) => {
    child = null;
    info = null;
    if (stopping) return process.exit(0);
    // Back off while the Kinect is missing / can't be opened: every start enumerates (opens) all
    // Kinects on the machine, so fast retries can stop the other relays' Kinects from opening.
    retryMs = Date.now() - startedAt > 30000 ? 2000 : Math.min(15000, retryMs * 2);
    console.error(`bridge exited (${sig ?? code}), restarting in ${retryMs / 1000} s…`);
    setTimeout(start, retryMs);
  });
}

setInterval(() => {
  if (child && Date.now() - lastData > STALL_MS) {
    console.error(`no frames for ${STALL_MS / 1000} s, restarting the bridge…`);
    lastData = Infinity; // once per bridge
    child.kill('SIGINT');
    const stuck = child;
    setTimeout(() => stuck.exitCode == null && stuck.signalCode == null && stuck.kill('SIGKILL'), 3000);
  }
}, 1000);

setInterval(() => {
  if (child && frames) console.log(`${(frames / 5).toFixed(1)} fps → ${wss.clients.size} client(s)${dropped ? `, ${dropped} dropped` : ''}`);
  frames = dropped = 0;
}, 5000);

function shutdown() {
  stopping = true;
  if (child) child.kill('SIGINT'); // lets the bridge close the device cleanly
  else process.exit(0);
  setTimeout(() => process.exit(0), 3000);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

start();
