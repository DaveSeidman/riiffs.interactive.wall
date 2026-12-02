// Records the fused pose feed (ws://localhost:8770, see vite.config.js) to a JSONL file, one
// pose message per line, until stopped (Ctrl-C). Analyse with scripts/analyze-poses.mjs.
//
//   node scripts/record-poses.mjs recordings/round1.poses.jsonl

import { createWriteStream, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const WebSocket = require('ws');
const out = process.argv[2];
if (!out) {
  console.error('usage: node scripts/record-poses.mjs <file.jsonl> [ws://localhost:8770]');
  process.exit(1);
}
mkdirSync(dirname(out), { recursive: true });
const file = createWriteStream(out);
let n = 0;

function connect() {
  const ws = new WebSocket(process.argv[3] ?? 'ws://localhost:8770');
  ws.on('open', () => console.log(`recording poses -> ${out}`));
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.type !== 'poses') return;
    file.write(`${JSON.stringify({ ...m, rx: Date.now() })}\n`);
    n++;
  });
  ws.on('close', () => setTimeout(connect, 1000));
  ws.on('error', () => {});
}
connect();
setInterval(() => console.log(`${n} frames`), 10000);

const stop = () => file.end(() => (console.log(`stopped: ${n} frames in ${out}`), process.exit(0)));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
