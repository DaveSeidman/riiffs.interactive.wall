import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, rename, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { WALL_RENDERS } from "../src/experience/wall-render.js";

const origin = new URL(process.env.LUNAR_RENDER_URL || "http://localhost:8081").origin;
const chrome = process.env.LUNAR_CHROME_DEBUG || "http://127.0.0.1:9408";
const output = resolve(process.env.LUNAR_RENDER_DIR || "renders");
const seconds = Number(process.env.LUNAR_RENDER_SECONDS || 120);
const fps = 30, fade = 2;
const workers = Number(process.env.LUNAR_RENDER_WORKERS || 1);
if (!Number.isInteger(seconds) || seconds <= fade || !Number.isInteger(workers) || workers < 1)
  throw new Error("Use an integer duration above two seconds and at least one worker.");

const allJobs = Object.keys(WALL_RENDERS).flatMap(wall => ["pulse", "blush"].map(mode => `${wall}-${mode}`));
const jobs = process.argv.length > 2 ? process.argv.slice(2) : allJobs;
if (new Set(jobs).size !== jobs.length || jobs.some(job => !allJobs.includes(job)))
  throw new Error(`Choose distinct jobs from ${allJobs.join(", ")}`);
await mkdir(output, { recursive: true });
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
  const mimeType = ["video/mp4;codecs=avc1", "video/webm;codecs=vp8"].find(type => MediaRecorder.isTypeSupported(type));
  if (!mimeType) throw new Error("Chrome has no compatible video-only encoder.");
  const stream = canvas.captureStream(fps);
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: width > 1920 ? 28e6 : 16e6 });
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

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "inherit"] });
    let stdout = "";
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.on("error", reject);
    child.on("exit", code => code === 0 ? resolve(stdout) : reject(new Error(`${command} exited with ${code}`)));
  });
}

async function finish(job, path, { width, height }) {
  const raw = JSON.parse(await run("ffprobe", ["-v", "error", "-count_packets", "-show_streams", "-show_format", "-of", "json", path]));
  const source = raw.streams.find(s => s.codec_type === "video");
  if (source?.width !== width || source.height !== height || Number(raw.format.duration || source.duration) < seconds + fade - .2)
    throw new Error(`Capture is undersized or too short: ${JSON.stringify({ width: source?.width, height: source?.height, seconds: raw.format.duration })}`);
  const capturedFrames = Number(source.nb_frames || source.nb_read_packets);
  if (capturedFrames) console.log(`${job}: ${(capturedFrames / Number(raw.format.duration)).toFixed(1)} captured fps`);
  const first = fps * fade, tail = fps * seconds, end = fps * (seconds + fade);
  // Start at source second two. The last two seconds blend back to the
  // original head, landing one frame before the opening on every repeat.
  const filter = [
    `[0:v]fps=${fps}:start_time=0,tpad=stop_mode=clone:stop_duration=0.3,split=3[bodySrc][tailSrc][headSrc]`,
    `[bodySrc]trim=start_frame=${first}:end_frame=${tail},setpts=PTS-STARTPTS[body]`,
    `[tailSrc]trim=start_frame=${tail}:end_frame=${end},setpts=PTS-STARTPTS[tail]`,
    `[headSrc]trim=end_frame=${first},setpts=PTS-STARTPTS[head]`,
    `[tail][head]blend=all_expr='A*(1-N/${first+1})+B*N/${first+1}'[seam]`,
    "[body][seam]concat=n=2:v=1:a=0[out]",
  ].join(";");
  const staged = join(scratch, `${job}.mp4`);
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", path, "-filter_complex_threads", "2",
    "-filter_complex", filter, "-map", "[out]", "-an", "-c:v", "libx264",
    "-preset", "veryfast", "-crf", "18", "-threads", "4", "-pix_fmt", "yuv420p", "-movflags", "+faststart", staged]);
  const result = JSON.parse(await run("ffprobe", ["-v", "error", "-show_streams", "-of", "json", staged]));
  const [video] = result.streams;
  if (result.streams.length !== 1 || video.codec_type !== "video" || video.width !== width ||
      video.height !== height || Number(video.nb_frames) !== seconds * fps || Math.abs(Number(video.duration) - seconds) > .001)
    throw new Error(`Unexpected finished video properties for ${job}`);
  const file = join(output, `lunar-${job}.mp4`);
  await rename(staged, file);
  console.log(`${job}: finished ${width}x${height}, ${seconds}s, ${fps}fps (${Math.round((await stat(file)).size / 1e6)} MB)`);
}

async function render(job) {
  const mode = job.endsWith("-blush") ? "blush" : "pulse";
  const wall = job.slice(0, -(mode.length + 1));
  const profile = WALL_RENDERS[wall];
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
    const loaded = await cdp.call("Page.navigate", { url: `${origin}/?render=${wall}&mode=${mode}` });
    if (loaded.errorText) throw new Error(loaded.errorText);
    for (let i = 0; i < 40; i++) {
      await new Promise(resolve => setTimeout(resolve, 500));
      if (await cdp.evaluate(`document.querySelector("canvas")?.width === ${profile.width}`)) break;
      if (i === 39) throw new Error("The render canvas did not start.");
    }
    await new Promise(resolve => setTimeout(resolve, 4500));
    if (cdp.errors.length) throw new Error(cdp.errors.join("\n"));
    const preview = await cdp.call("Page.captureScreenshot", { format: "jpeg", quality: 78 });
    await writeFile(join(scratch, `${job}.jpg`), Buffer.from(preview.data, "base64"));
    console.log(`${job}: recording ${seconds + fade}s, frame preview ${join(scratch, `${job}.jpg`)}`);
    const endpoint = `http://127.0.0.1:${server.address().port}${route}`;
    await cdp.evaluate(`(${record.toString()})(${JSON.stringify({ ...profile, fps, duration: seconds + fade, endpoint })})`);
    if (cdp.errors.length) throw new Error(cdp.errors.join("\n"));
  } finally {
    pending.delete(route);
    cdp.socket.close();
    await fetch(`${chrome}/json/close/${target.id}`).catch(() => {});
  }
  await finish(job, rawPath, profile);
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
