import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, rename, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { WALL_RENDERS, wallRenderProfile } from "../src/experience/wall-render.js";

const origin = new URL(process.env.LUNAR_RENDER_URL || "http://localhost:8081").origin;
const chrome = process.env.LUNAR_CHROME_DEBUG || "http://127.0.0.1:9408";
const output = process.env.LUNAR_RENDER_DIR;
const hapEncoder = process.env.LUNAR_HAP_ENCODER;
const savedCaptures = process.env.LUNAR_SAVED_CAPTURES;
const alignmentGuides = process.env.LUNAR_RENDER_ALIGNMENT === "1";
const nativePlate = process.env.LUNAR_RENDER_NATIVE_PLATE === "1";
const separateWalls = nativePlate || process.env.LUNAR_RENDER_SEPARATE_WALLS === "1";
const seconds = Number(process.env.LUNAR_RENDER_SECONDS || 120);
const fps = 30, fade = 2;
const workers = Number(process.env.LUNAR_RENDER_WORKERS || 1);
if (!Number.isInteger(seconds) || seconds <= fade || !Number.isInteger(workers) || workers < 1)
  throw new Error("Use an integer duration above two seconds and at least one worker.");

const allJobs = Object.keys(WALL_RENDERS).flatMap(wall => ["pulse", "blush"].map(mode => `${wall}-${mode}`));
const jobs = process.argv.length > 2 ? process.argv.slice(2) : allJobs;
if (new Set(jobs).size !== jobs.length || jobs.some(job => !allJobs.includes(job)))
  throw new Error(`Choose distinct jobs from ${allJobs.join(", ")}`);
const scratch = await mkdtemp(join(tmpdir(), "lunar-wall-renders-"));
const pending = new Map();

const server = createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.writeHead(204).end();
  const path = pending.get(req.url);
  if (req.method !== "POST" || !path || req.headers.origin !== origin)
    return res.writeHead(404).end();
  try {
    await pipeline(req, createWriteStream(path, { flags: "wx" }));
    res.writeHead(204).end();
  } catch (error) {
    res.writeHead(500).end(error.message);
  }
});
await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", resolve);
});

class DevTools {
  constructor(url) {
    this.socket = new WebSocket(url);
    this.calls = new Map();
    this.sequence = 0;
    this.errors = [];
    this.ready = new Promise((resolve, reject) => {
      this.socket.addEventListener("open", resolve, { once: true });
      this.socket.addEventListener("error", reject, { once: true });
    });
    this.socket.addEventListener("message", ({ data }) => {
      const message = JSON.parse(data);
      const call = this.calls.get(message.id);
      if (call) {
        this.calls.delete(message.id);
        if (message.error) call.reject(new Error(message.error.message));
        else call.resolve(message.result);
      }
      if (message.method === "Runtime.exceptionThrown")
        this.errors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
      if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error")
        this.errors.push(message.params.args.map(item => item.value ?? item.description).join(" "));
      if (message.method === "Runtime.consoleAPICalled" && message.params.type === "info") {
        const status = message.params.args[0]?.value;
        if (typeof status === "string" && status.startsWith("Frame export ")) console.log(status);
      }
    });
    this.socket.addEventListener("close", () => {
      for (const { reject } of this.calls.values()) reject(new Error("Chrome disconnected."));
      this.calls.clear();
    });
  }
  async call(method, params = {}) {
    await this.ready;
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      this.calls.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression) {
    const reply = await this.call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
    return reply.result.value;
  }
}

async function record({ width, height, fps, duration, endpoint }) {
  const canvas = document.querySelector("canvas");
  if (canvas?.width !== width || canvas?.height !== height)
    throw new Error(`Unexpected canvas size: ${canvas?.width}x${canvas?.height}`);
  const formats = ["video/mp4;codecs=avc1", "video/webm;codecs=vp8"];
  if (width > 4096) formats.reverse();
  const mimeType = formats.find(type => MediaRecorder.isTypeSupported(type));
  if (!mimeType) throw new Error("Chrome has no compatible video-only encoder.");
  const stream = canvas.captureStream(fps);
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: width > 4096 ? 50e6 : width > 1920 ? 28e6 : 16e6 });
  const chunks = [];
  recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
  try {
    await new Promise((resolve, reject) => {
      recorder.onstop = resolve;
      recorder.onerror = event => reject(event.error);
      recorder.onstart = () => setTimeout(() => recorder.stop(), duration * 1000 + 250);
      recorder.start(1000);
    });
    const blob = new Blob(chunks, { type: mimeType });
    const result = await fetch(endpoint, { method: "POST", body: blob });
    if (!result.ok) throw new Error(`Capture upload failed: ${result.status}`);
    return { bytes: blob.size, mimeType };
  } finally {
    for (const track of stream.getTracks()) track.stop();
  }
}

async function recordOffline({ width, height, fps, duration, endpoint, job }) {
  const canvas = document.querySelector("canvas");
  const advance = window.__LUNAR_ADVANCE_RENDER__;
  if (!advance || canvas?.width !== width || canvas?.height !== height)
    throw new Error("Offline render canvas did not initialize at the expected size.");

  const count = duration * fps;
  const header = new DataView(new ArrayBuffer(32));
  header.setUint32(0, 0x444b4946); // DKIF
  header.setUint16(6, 32, true);
  header.setUint32(8, 0x56503830); // VP80
  header.setUint16(12, width, true);
  header.setUint16(14, height, true);
  header.setUint32(16, fps, true);
  header.setUint32(20, 1, true);
  header.setUint32(24, count, true);
  const chunks = [header.buffer];
  const config = { codec: "vp8", width, height, framerate: fps, bitrate: 40e6 };
  if (!(await VideoEncoder.isConfigSupported(config)).supported)
    throw new Error("Chrome does not support VP8 encoding at the plate resolution.");
  let failure;
  const encoder = new VideoEncoder({
    output(chunk) {
      const frame = new DataView(new ArrayBuffer(12 + chunk.byteLength));
      frame.setUint32(0, chunk.byteLength, true);
      frame.setBigUint64(4, BigInt(Math.round(chunk.timestamp * fps / 1e6)), true);
      chunk.copyTo(new Uint8Array(frame.buffer, 12));
      chunks.push(frame.buffer);
    },
    error(error) { failure = error; },
  });
  encoder.configure(config);
  try {
    for (let i = 0; i < 30; i++) advance((i + 1) / fps);
    for (let i = 0; i < count; i++) {
      while (encoder.encodeQueueSize > 3 && !failure)
        await new Promise(resolve => encoder.addEventListener("dequeue", resolve, { once: true }));
      if (failure) throw failure;
      advance((i + 31) / fps);
      const frame = new VideoFrame(canvas, { timestamp: Math.round(i * 1e6 / fps) });
      encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      frame.close();
      if ((i + 1) % 150 === 0) console.info(`Frame export ${job} ${i + 1}/${count}`);
    }
    await encoder.flush();
    if (failure) throw failure;
  } finally {
    if (encoder.state !== "closed") encoder.close();
  }
  if (chunks.length !== count + 1) throw new Error(`Expected ${count} encoded frames, received ${chunks.length - 1}.`);
  const result = await fetch(endpoint, { method: "POST", body: new Blob(chunks) });
  if (!result.ok) throw new Error(`Capture upload failed: ${result.status}`);
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "inherit"] });
    let stdout = "";
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.on("error", reject);
    child.on("exit", code => code === 0 ? resolve(stdout) : reject(new Error(`${command} exited with ${code}`)));
  });
}

async function finish(job, path, { width, height, panel, wallPanels: layoutPanels }, mode) {
  const wallPanels = nativePlate ? null : layoutPanels;
  const raw = JSON.parse(await run("ffprobe", ["-v", "error", "-count_packets", "-show_streams", "-show_format", "-of", "json", path]));
  const source = raw.streams.find(s => s.codec_type === "video");
  let duration = Number(raw.format.duration) || Number(source?.duration);
  if (!Number.isFinite(duration)) {
    const timing = JSON.parse(await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "packet=pts_time,duration_time", "-of", "json", path]));
    const end = timing.packets?.at(-1);
    duration = Number(end?.pts_time) + (Number(end?.duration_time) || 1 / fps);
  }
  if (source?.width !== width || source.height !== height || !(duration >= (seconds + fade) * .86))
    throw new Error(`Capture is undersized or too short: ${JSON.stringify({ width: source?.width, height: source?.height, seconds: duration })}`);
  const capturedFrames = Number(source.nb_frames) || Number(source.nb_read_packets);
  if (capturedFrames) console.log(`${job}: ${(capturedFrames / duration).toFixed(1)} captured fps`);
  const first = fps * fade, tail = fps * seconds, end = fps * (seconds + fade);
  const retime = duration < seconds + fade - .25 ? (seconds + fade + .15) / duration : 1;
  // Start at source second two. The last two seconds blend back to the
  // original head, landing one frame before the opening on every repeat.
  const filter = [
    `[0:v]setpts=(PTS-STARTPTS)*${retime},fps=${fps}:start_time=0,tpad=stop_mode=clone:stop_duration=0.3,split=3[bodySrc][tailSrc][headSrc]`,
    `[bodySrc]trim=start_frame=${first}:end_frame=${tail},setpts=PTS-STARTPTS[body]`,
    `[tailSrc]trim=start_frame=${tail}:end_frame=${end},setpts=PTS-STARTPTS[tail]`,
    `[headSrc]trim=end_frame=${first},setpts=PTS-STARTPTS[head]`,
    `[tail][head]blend=all_expr='A*(1-N/${first+1})+B*N/${first+1}'[seam]`,
    "[body][seam]concat=n=2:v=1:a=0[out]",
  ];
  const extension = hapEncoder ? "mov" : "mp4";
  const codecOptions = hapEncoder
    ? ["-c:v", "hap", "-format", "hap", "-chunks", "8", "-threads", "4"]
    : ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-threads", "4", "-pix_fmt", "yuv420p"];
  const files = (wallPanels ?? [{ panel, width }]).map(({ panel: name, width }, index) => {
    const fileName = `lunar-${name}-${mode}.${extension}`;
    return { width, fileName, staged: join(scratch, fileName), stream: wallPanels ? `wall${index}` : "out" };
  });
  if (wallPanels) {
    filter.push(`[out]split=${files.length}${files.map((_, i) => `[crop${i}]`).join("")}`);
    wallPanels.forEach(({ width, x }, i) => filter.push(`[crop${i}]crop=${width}:${height}:${x}:0[${files[i].stream}]`));
  }
  await run(hapEncoder || "ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", path, "-filter_complex_threads", "2",
    "-filter_complex", filter.join(";"), ...files.flatMap(({ stream, staged }) =>
      ["-map", `[${stream}]`, "-an", ...codecOptions, "-movflags", "+faststart", staged])]);
  await Promise.all(files.map(async ({ staged, width, fileName }) => {
    const result = JSON.parse(await run("ffprobe", ["-v", "error", "-show_streams", "-of", "json", staged]));
    const [video] = result.streams;
    if (result.streams.length !== 1 || video.codec_type !== "video" || video.width !== width ||
        video.height !== height || Number(video.nb_frames) !== seconds * fps || Math.abs(Number(video.duration) - seconds) > .001)
      throw new Error(`Unexpected finished video properties for ${fileName}`);
  }));
  const folder = resolve(output ?? join("renders", panel === "full-bleed" && !wallPanels ? "full-bleed" : "segmented"));
  await mkdir(folder, { recursive: true });
  for (const { staged, fileName, width } of files) {
    const file = join(folder, fileName);
    await rename(staged, file);
    console.log(`${job}: finished ${fileName} ${width}x${height}, ${seconds}s, ${fps}fps (${Math.round((await stat(file)).size / 1e6)} MB)`);
  }
}

async function render(job) {
  const mode = job.endsWith("-blush") ? "blush" : "pulse";
  const wall = job.slice(0, -(mode.length + 1));
  const profile = wallRenderProfile(wall, mode, { separateWalls, nativePlate, loopSeconds: seconds });
  const offline = profile.width > 4096;
  if (savedCaptures) {
    await finish(job, join(savedCaptures, `${job}.capture`), profile, mode);
    return;
  }
  const target = await fetch(`${chrome}/json/new?about:blank`, { method: "PUT" }).then(response => {
    if (!response.ok) throw new Error(`Chrome target creation failed: ${response.status}`);
    return response.json();
  });
  const cdp = new DevTools(target.webSocketDebuggerUrl);
  const rawPath = join(scratch, `${job}.capture`);
  const route = `/${crypto.randomUUID()}`;
  pending.set(route, rawPath);
  try {
    await cdp.call("Runtime.enable");
    await cdp.call("Page.enable");
    await cdp.call("Page.bringToFront");
    await cdp.call("Emulation.setDeviceMetricsOverride", {
      width: profile.width, height: profile.height, deviceScaleFactor: 1, mobile: false,
    });
    const layout = nativePlate ? "&nativePlate" : separateWalls ? "&separateWalls" : "";
    const loaded = await cdp.call("Page.navigate", { url: `${origin}/?render=${wall}&mode=${mode}&loopSeconds=${seconds}${offline ? "&capture" : ""}${alignmentGuides ? "&alignmentGuides" : ""}${layout}` });
    if (loaded.errorText) throw new Error(loaded.errorText);
    for (let i = 0; i < 40; i++) {
      await new Promise(resolve => setTimeout(resolve, 500));
      if (cdp.errors.length) throw new Error(cdp.errors.join("\n"));
      if (await cdp.evaluate(`document.querySelector("canvas")?.width === ${profile.width}`)) break;
      if (i === 39) throw new Error("The render canvas did not start.");
    }
    await new Promise(resolve => setTimeout(resolve, 4500));
    if (cdp.errors.length) throw new Error(cdp.errors.join("\n"));
    const preview = await cdp.call("Page.captureScreenshot", { format: "jpeg", quality: 78 });
    await writeFile(join(scratch, `${job}.jpg`), Buffer.from(preview.data, "base64"));
    const duration = seconds + fade;
    console.log(`${job}: recording ${duration}s, frame preview ${join(scratch, `${job}.jpg`)}`);
    const endpoint = `http://127.0.0.1:${server.address().port}${route}`;
    const capture = offline ? recordOffline : record;
    await cdp.evaluate(`(${capture.toString()})(${JSON.stringify({ ...profile, fps, duration, endpoint, job })})`);
    if (cdp.errors.length) throw new Error(cdp.errors.join("\n"));
  } finally {
    pending.delete(route);
    cdp.socket.close();
    await fetch(`${chrome}/json/close/${target.id}`).catch(() => {});
  }
  await finish(job, rawPath, profile, mode);
}

try {
  await Promise.all(Array.from({ length: workers }, async () => {
    while (jobs.length) {
      const job = jobs.shift();
      try {
        await render(job);
      } catch (error) {
        console.error(`${job}: ${error.message} (capture work files: ${scratch})`);
        process.exitCode = 1;
      }
    }
  }));
} finally {
  server.close();
}
