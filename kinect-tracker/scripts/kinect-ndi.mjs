// Sends the fused Kinect skeletons as an NDI video source, rendered natively (no browser), so it
// works without OBS's browser source and at exactly the size asked for.
//
//   npm run kinect:ndi [-- --name "Kinect Poses" --size 3840x1080 --fps 30]
//
// Poses + output framing come from the dev server's pose feed (ws://localhost:8770, see
// vite.config.js), which relays what /kinect.html tracks. /kinect.html must be open, and framing
// is set from /kinect-output.html (any browser), which shows the same picture.
// Needs the NDI runtime (libndi) installed, e.g. from NDI Tools or the NDI SDK.

import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { createCanvas } from '@napi-rs/canvas';
import koffi from 'koffi';
import { DEFAULT_OUTPUT, renderPoses } from '../src/kinect/render-poses.js';

const require = createRequire(import.meta.url);
const WebSocket = require('ws');

const args = process.argv.slice(2);
const arg = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const NAME = arg('--name', 'Kinect Poses');
const [W, H] = arg('--size', '3840x1080').split('x').map(Number);
const FPS = Number(arg('--fps', 30));
const FEED = arg('--feed', 'ws://localhost:8770');
const LIB = [process.env.NDI_LIB, '/usr/local/lib/libndi.dylib', '/Library/NDI SDK for Apple/lib/macOS/libndi.dylib'].find(
  (p) => p && existsSync(p),
);
if (!LIB) {
  console.error('libndi not found. Install NDI Tools / the NDI SDK, or set NDI_LIB=/path/to/libndi.dylib');
  process.exit(1);
}

// ---------------------------------------------------------------- NDI (Processing.NDI.Lib.h, v6)

const ndi = koffi.load(LIB);
const SendCreate = koffi.struct('NDIlib_send_create_t', {
  p_ndi_name: 'const char *',
  p_groups: 'const char *',
  clock_video: 'bool',
  clock_audio: 'bool',
});
const VideoFrame = koffi.struct('NDIlib_video_frame_v2_t', {
  xres: 'int',
  yres: 'int',
  FourCC: 'uint32_t',
  frame_rate_N: 'int',
  frame_rate_D: 'int',
  picture_aspect_ratio: 'float',
  frame_format_type: 'int',
  timecode: 'int64_t',
  p_data: 'uint8_t *',
  line_stride_in_bytes: 'int',
  p_metadata: 'const char *',
  timestamp: 'int64_t',
});
const initialize = ndi.func('bool NDIlib_initialize()');
const destroyLib = ndi.func('void NDIlib_destroy()');
const sendCreate = ndi.func('void *NDIlib_send_create(const NDIlib_send_create_t *p_create_settings)');
const sendDestroy = ndi.func('void NDIlib_send_destroy(void *p_instance)');
const sendVideo = ndi.func('void NDIlib_send_send_video_v2(void *p_instance, const NDIlib_video_frame_v2_t *p_video_data)');
const getConnections = ndi.func('int NDIlib_send_get_no_connections(void *p_instance, uint32_t timeout_in_ms)');

const FOURCC_RGBA = 0x41424752; // 'R','G','B','A'
const FORMAT_PROGRESSIVE = 1;
const TIMECODE_SYNTH = 9223372036854775807n;

if (!initialize()) {
  console.error('NDIlib_initialize failed (unsupported CPU?)');
  process.exit(1);
}
const sender = sendCreate({ p_ndi_name: NAME, p_groups: null, clock_video: false, clock_audio: false });
if (!sender) {
  console.error('NDIlib_send_create failed');
  process.exit(1);
}

// ---------------------------------------------------------------- poses + framing

let frame = null;
const S = { ...DEFAULT_OUTPUT };
let feedUp = false;

function connect() {
  const ws = new WebSocket(FEED);
  ws.on('open', () => {
    feedUp = true;
    console.log(`pose feed connected (${FEED})`);
  });
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.type === 'poses') frame = m;
    else if (m.type === 'output-settings') {
      const { type, ...settings } = m;
      Object.assign(S, settings);
    }
  });
  ws.on('close', () => {
    if (feedUp) console.log('pose feed lost (is the dev server running?), retrying…');
    feedUp = false;
    setTimeout(connect, 1000);
  });
  ws.on('error', () => {});
}
connect();

// ---------------------------------------------------------------- render + send loop

const canvas = createCanvas(W, H);
const ctx = canvas.getContext('2d');
const video = {
  xres: W,
  yres: H,
  FourCC: FOURCC_RGBA,
  frame_rate_N: FPS * 1000,
  frame_rate_D: 1000,
  picture_aspect_ratio: W / H,
  frame_format_type: FORMAT_PROGRESSIVE,
  timecode: TIMECODE_SYNTH,
  p_data: null,
  line_stride_in_bytes: W * 4,
  p_metadata: null,
  timestamp: 0n,
};

let sent = 0;
let renderMs = 0;
setInterval(() => {
  const t0 = performance.now();
  renderPoses(ctx, W, H, frame, S);
  video.p_data = canvas.data(); // RGBA, tightly packed
  sendVideo(sender, video);
  renderMs = performance.now() - t0;
  sent++;
}, 1000 / FPS);

console.log(`NDI source "${NAME}" ${W}×${H} @ ${FPS} fps`);
setInterval(() => {
  const people = frame && Date.now() - frame.t < 500 ? frame.people.length : 0;
  console.log(
    `${(sent / 5).toFixed(1)} fps · ${renderMs.toFixed(1)} ms/frame · ${getConnections(sender, 0)} NDI receiver(s) · ` +
      `${feedUp ? `${people} people` : 'no pose feed'}`,
  );
  sent = 0;
}, 5000);

function shutdown(signal) {
  console.log(`stopping (${signal})`);
  sendDestroy(sender);
  destroyLib();
  process.exit(0);
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => shutdown(sig));
