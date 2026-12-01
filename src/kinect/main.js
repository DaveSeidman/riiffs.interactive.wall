// Kinect v2 test bench, one or more sensors. Each Kinect has its own relay
// (scripts/kinect-server.mjs, one per --serial / --port; see native/kinect-bridge.cpp for the
// binary layout). Pose runs per camera on color or IR; joints are lifted to 3D (metres, camera
// space: X right, Y down, Z forward) from that Kinect's own depth, placed in a shared world with
// each camera's placement, and fused across cameras like the ZED page (src/fusion.js).
//
// Relays: ?ports=8765,8766 (default) or ?port=8765 for just one.

import '../style.css';
import './kinect.css';
import { createElement as h, Fragment, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Leva, useControls, buttonGroup } from 'leva';
import { createPose, TORSO } from '../pose.js';
import { CHANNEL } from '../experience/engine.js';
import { kinectPoseFrame } from './pose-feed.js';
import { PoseTracker, WorldTracker } from '../tracking.js';
import { drawSkeleton, drawLabel, drawTop, colorForId, turboCss, PERSON_COLORS } from '../draw.js';
import {
  DEFAULT_EXTRINSICS, apply, extrinsicsToPose, toWorld, torsoCenter, fuse, solveYawTranslation, solveRigid, rotationToEuler,
} from '../fusion.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const PORTS = (params.get('ports') ?? params.get('port') ?? '8765,8766').split(',').map(Number).filter((port) => Number.isInteger(port) && port > 0 && port <= 65535);
if (!PORTS.length) PORTS.push(8765, 8766);
const WS_PROTOCOL = location.protocol === 'https:' ? 'wss:' : 'ws:';
const HOST = location.hostname || 'localhost';
const LIMB_REACH_M = 0.8; // joints further than this (in Z) from the torso are depth misses
const HISTORY = 30; // frames of raw depth kept for the noise (σ) readouts
const FEEDS = ['depth', 'ir', 'color'];

const S = {
  poseSource: 'ir', // IR is lit by the Kinect itself: works in the dark, and is pixel-aligned with depth
  poseModel: 'full',
  numPoses: 10, // per Kinect; each extra person adds pose time (see 'pose … ms' in stats)
  poseConf: 0.5,
  smooth: true,
  irMax: 4000,
  irGamma: 0.5,
  near: 0.5,
  far: 4.5,
  expMode: 'semi', // auto | semi (flicker-free) | manual
  expMs: 30,
  expGain: 2,
  expComp: 0,
  fuseDist: 0.7,
};

// ---------------------------------------------------------------- status

let statusTimer = null;
function setStatus(msg, isError = false) {
  const el = $('status');
  el.textContent = msg;
  el.className = msg ? (isError ? 'error' : 'info') : '';
  clearTimeout(statusTimer);
  if (msg) statusTimer = setTimeout(() => setStatus(''), isError ? 8000 : 4000);
}

let bumpControls = () => {}; // set by the control panel; re-syncs it after code changes a camera

// ---------------------------------------------------------------- lookup tables (shared)

const irLut = new Uint8Array(65536);
function buildIrLut() {
  for (let v = 0; v < 65536; v++) irLut[v] = Math.round(Math.min(1, v / S.irMax) ** S.irGamma * 255);
}

const TURBO = new Uint8Array(256 * 3);
for (let i = 0; i < 256; i++) {
  const [r, g, b] = turboCss(i / 255).match(/\d+/g).map(Number);
  TURBO.set([r, g, b], i * 3);
}
const depthLut = new Uint32Array(65536); // mm -> packed RGBA (little-endian ABGR)
function buildDepthLut() {
  const near = S.near * 1000;
  const span = Math.max(100, S.far * 1000 - near);
  depthLut[0] = 0xff000000;
  for (let mm = 1; mm < 65536; mm++) {
    const x = 1 - (mm - near) / span;
    if (x < 0 || x > 1) {
      depthLut[mm] = 0xff1a1a1a;
      continue;
    }
    const i = Math.round(x * 255) * 3;
    depthLut[mm] = 0xff000000 | (TURBO[i + 2] << 16) | (TURBO[i + 1] << 8) | TURBO[i];
  }
}
buildIrLut();
buildDepthLut();

// ---------------------------------------------------------------- depth helpers

/** Median of the non-zero depth values in a (2r+1)² window, in metres. */
function sampleDepth(data, w, h, u, v, r = 2) {
  const cx = Math.floor(u);
  const cy = Math.floor(v);
  if (cx < 0 || cy < 0 || cx >= w || cy >= h) return null;
  const vals = [];
  for (let y = Math.max(0, cy - r); y <= Math.min(h - 1, cy + r); y++)
    for (let x = Math.max(0, cx - r); x <= Math.min(w - 1, cx + r); x++) {
      const d = data[y * w + x];
      if (d) vals.push(d);
    }
  if (vals.length < 3) return null;
  vals.sort((a, b) => a - b);
  return vals[vals.length >> 1] / 1000;
}

function liftPeople(landmarks, grid) {
  const { data, w, h: gh, K } = grid;
  return landmarks.map((lms) => {
    const joints = lms.map((lm) => {
      const j = { x: lm.x, y: lm.y, vis: lm.visibility ?? 1, p3: null, w: null, rejected: false };
      const u = lm.x * w;
      const v = lm.y * gh;
      const z = sampleDepth(data, w, gh, u, v);
      if (z) j.p3 = { x: ((u - K.cx) / K.fx) * z, y: ((v - K.cy) / K.fy) * z, z };
      return j;
    });
    const tz = TORSO.map((i) => joints[i].p3?.z).filter((z) => z != null).sort((a, b) => a - b);
    const dist = tz.length ? tz[tz.length >> 1] : null;
    if (dist != null) for (const j of joints) if (j.p3 && Math.abs(j.p3.z - dist) > LIMB_REACH_M) j.rejected = true;
    return { joints, dist };
  });
}

function parse(buf) {
  const dv = new DataView(buf);
  const f = {
    seq: dv.getUint32(4, true),
    t: dv.getFloat64(8, true),
    dw: dv.getUint16(16, true),
    dh: dv.getUint16(18, true),
    zw: dv.getUint16(20, true),
    zh: dv.getUint16(22, true),
    cw: dv.getUint16(24, true),
    ch: dv.getUint16(26, true),
  };
  const jl = dv.getUint32(28, true);
  const nD = f.dw * f.dh;
  let o = 32;
  f.depth = new Uint16Array(buf, o, nD);
  o += nD * 2;
  f.ir = new Uint16Array(buf, o, nD);
  o += nD * 2;
  f.zdepth = new Uint16Array(buf, o, f.zw * f.zh);
  o += f.zw * f.zh * 2;
  f.jpeg = new Uint8Array(buf, o, jl);
  return f;
}

const sigma = (arr) => {
  const v = arr.filter((x) => x != null);
  if (v.length < 2) return null;
  const m = v.reduce((a, b) => a + b, 0) / v.length;
  return { mean: m, sd: Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1)), n: v.length };
};

// ---------------------------------------------------------------- one Kinect

class KinectCam {
  constructor(index, port) {
    this.index = index;
    this.port = port;
    this.name = `Kinect ${index + 1}`;
    // orientation of the image / pose input; placement in the world
    this.mirror = false;
    this.flipY = false;
    this.upsideDown = false; // ceiling mount: rotates the view + pose input 180° and the 3D
    this.feed = 'depth'; // which image the tile shows
    this.extr = { ...DEFAULT_EXTRINSICS };
    this.updatePose();

    this.socket = null;
    this.info = null;
    this.connected = false;
    this.loadedSerial = null;
    this.pending = null;
    this.busy = false;

    this.landmarker = null;
    this.poseKey = '';
    this.lastPoseTs = 0;
    this.tracker = new PoseTracker();
    this.people = [];
    this.tracks = [];
    this.globalIds = new Map(); // per-camera track id -> fused world id
    this.latest = null; // { t, people } for the fusion loop
    this.seq = 0;
    this.fusedSeq = 0;

    this.probe = null; // { x, y } normalised, in the (un-mirrored) depth image
    this.probeHist = [];
    this.torsoHist = new Map(); // trackId -> recent raw torso Z
    this.stats = { frames: 0, bytes: 0, latency: 0, poseMs: 0, valid: 0, decodeMs: 0, fps: 0, mbps: 0 };

    this.irCanvas = document.createElement('canvas');
    this.depthCanvas = document.createElement('canvas');
    this.poseCanvas = document.createElement('canvas');
    this.irImg = null;
    this.depthImg = null;

    this.buildDom();
    this.connect();
  }

  get fx() {
    return this.mirror !== this.upsideDown;
  }
  get fy() {
    return this.flipY !== this.upsideDown;
  }
  get halfFov() {
    const K = this.info && (S.poseSource === 'color' ? this.info.color : this.info.depth);
    return K ? Math.atan(K.w / 2 / K.fx) : (35 * Math.PI) / 180;
  }

  updatePose() {
    this.worldPose = extrinsicsToPose({ ...this.extr, roll: this.extr.roll + (this.upsideDown ? 180 : 0) });
  }

  // ---- settings persistence (per Kinect serial, so swapping relays/cables can't mix them up)

  get storeKey() {
    return this.info ? `kinect-cam-${this.info.serial}` : null;
  }
  save() {
    if (!this.storeKey) return;
    try {
      const { mirror, flipY, upsideDown, feed, extr } = this;
      localStorage.setItem(this.storeKey, JSON.stringify({ mirror, flipY, upsideDown, feed, extr }));
    } catch {}
  }
  load() {
    try {
      const v = JSON.parse(localStorage.getItem(this.storeKey) ?? 'null');
      if (!v) return;
      Object.assign(this, { mirror: !!v.mirror, flipY: !!v.flipY, upsideDown: !!v.upsideDown });
      if (FEEDS.includes(v.feed)) this.feed = v.feed;
      this.showFeed();
      this.extr = { ...DEFAULT_EXTRINSICS, ...v.extr };
      this.updatePose();
      bumpControls();
    } catch {}
  }

  set(key, v) {
    if (key in this.extr) this.extr[key] = v;
    else this[key] = v;
    if (key === 'upsideDown' || key in this.extr) this.updatePose();
    if (key === 'feed') this.showFeed();
    this.save();
  }

  // ---- DOM

  buildDom() {
    const el = document.createElement('section');
    el.className = 'panel kcam off';
    el.innerHTML = `
      <h2>${this.name} <span class="kinfo">ws :${this.port} · connecting…</span>
        <span class="kfeeds">${FEEDS.map((f) => `<button data-feed="${f}">${f}</button>`).join('')}</span>
      </h2>
      <canvas width="512" height="424"></canvas>`;
    $('kcams').append(el);
    this.el = el;
    this.infoEl = el.querySelector('.kinfo');
    this.ctx = el.querySelector('canvas').getContext('2d');
    for (const b of el.querySelectorAll('.kfeeds button')) b.addEventListener('click', () => this.set('feed', b.dataset.feed));
    this.showFeed();

    // click: calibration point while picking, otherwise probe depth (depth / IR feeds)
    const c = this.ctx.canvas;
    const toSensor = (e) => {
      const r = c.getBoundingClientRect(); // the canvas is letterboxed by object-fit
      const s = Math.min(r.width / c.width, r.height / c.height);
      const x = (e.clientX - r.left - (r.width - c.width * s) / 2) / (c.width * s);
      const y = (e.clientY - r.top - (r.height - c.height * s) / 2) / (c.height * s);
      if (x < 0 || x > 1 || y < 0 || y > 1) return null;
      return { x: this.fx ? 1 - x : x, y: this.fy ? 1 - y : y };
    };
    c.addEventListener('click', (e) => {
      const pt = toSensor(e);
      if (!pt) return;
      if (picking(this)) return addPick(this, pt);
      if (this.feed === 'color') return;
      this.probe = pt;
      this.probeHist.length = 0;
    });
    c.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (picking(this)) return undoPick(this);
      this.probe = null;
    });
  }

  /** 3D point (camera space) under a normalised point in the current feed, or null. */
  pointAt(pt) {
    const f = this.lastFrame;
    if (!f || !this.info) return null;
    const img = this.feed === 'color' ? 'color' : 'depth';
    const g = img === 'color' ? { data: f.zdepth, w: f.zw, h: f.zh, K: this.info.zdepth } : { data: f.depth, w: f.dw, h: f.dh, K: this.info.depth };
    const u = pt.x * g.w;
    const v = pt.y * g.h;
    const z = sampleDepth(g.data, g.w, g.h, u, v, 3);
    return z ? { img, p3: { x: ((u - g.K.cx) / g.K.fx) * z, y: ((v - g.K.cy) / g.K.fy) * z, z } } : null;
  }

  /** A stored point { img, x, y, p3 } in the current feed's normalised coords (flips applied), or null. */
  feedPos(pt) {
    const img = this.feed === 'color' ? 'color' : 'depth';
    let { x, y } = pt;
    if (pt.img !== img) {
      const K = this.info?.[img];
      if (!K) return null;
      x = (K.fx * (pt.p3.x / pt.p3.z) + K.cx) / K.w;
      y = (K.fy * (pt.p3.y / pt.p3.z) + K.cy) / K.h;
    }
    return { x: this.fx ? 1 - x : x, y: this.fy ? 1 - y : y };
  }

  showFeed() {
    for (const b of this.el.querySelectorAll('.kfeeds button')) b.classList.toggle('on', b.dataset.feed === this.feed);
    this.ctx.canvas.classList.toggle('probeable', this.feed !== 'color');
  }

  // ---- connection

  connect() {
    const ws = new WebSocket(`${WS_PROTOCOL}//${HOST}:${this.port}`);
    this.socket = ws;
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      this.connected = true;
      this.infoEl.textContent = `ws :${this.port} · waiting for bridge…`;
    };
    ws.onmessage = (e) => {
      if (typeof e.data === 'string') {
        this.info = JSON.parse(e.data);
        if (this.loadedSerial !== this.info.serial) {
          this.loadedSerial = this.info.serial;
          this.load();
        }
        this.sendExposure(); // (re)apply ours whenever the bridge (re)starts
        this.infoEl.textContent = `SN ${this.info.serial} · ws :${this.port}`;
        this.el.classList.remove('off');
        return;
      }
      this.stats.frames++;
      this.stats.bytes += e.data.byteLength;
      this.pending = e.data; // only the newest frame matters
      this.pump();
    };
    ws.onclose = () => {
      if (this.connected) setStatus(`${this.name} relay disconnected`, true);
      this.connected = false;
      this.info = null;
      this.latest = null;
      this.el.classList.add('off');
      this.infoEl.textContent = `ws :${this.port} · not connected`;
      setTimeout(() => this.connect(), 1000);
    };
  }

  sendExposure() {
    const cmd =
      S.expMode === 'auto' ? `exposure auto ${S.expComp}` : S.expMode === 'semi' ? `exposure semi ${S.expMs}` : `exposure manual ${S.expMs} ${S.expGain}`;
    if (this.socket?.readyState === 1) this.socket.send(cmd);
  }

  // ---- pose model (one per camera: VIDEO mode keeps per-stream tracking state)

  async ensurePose() {
    const key = `${S.poseModel}/${S.numPoses}/${S.poseConf}`;
    if (key === this.poseKey) return;
    this.poseKey = key;
    const old = this.landmarker;
    this.landmarker = null;
    old?.close();
    try {
      const lm = await createPose({ model: S.poseModel, numPoses: S.numPoses, minConf: S.poseConf });
      if (this.poseKey === key) this.landmarker = lm;
      else lm.close();
    } catch (e) {
      setStatus(`${this.name} pose model: ${e.message}`, true);
    }
  }

  // ---- frames

  async pump() {
    if (this.busy) return;
    this.busy = true;
    while (this.pending) {
      const buf = this.pending;
      this.pending = null;
      try {
        await this.processFrame(parse(buf));
      } catch (e) {
        console.error(e);
        setStatus(`${this.name}: ${e.message}`, true);
      }
    }
    this.busy = false;
  }

  /** View flips apply to the pose input too (it does badly on upside-down people). */
  poseInput(img, w, hh) {
    if (!this.fx && !this.fy) return img;
    const c = this.poseCanvas;
    if (c.width !== w || c.height !== hh) {
      c.width = w;
      c.height = hh;
    }
    this.drawOriented(c.getContext('2d'), img, w, hh);
    return c;
  }

  drawOriented(ctx, img, w, hh) {
    ctx.save();
    ctx.translate(this.fx ? w : 0, this.fy ? hh : 0);
    ctx.scale(this.fx ? -1 : 1, this.fy ? -1 : 1);
    ctx.drawImage(img, 0, 0, w, hh);
    ctx.restore();
  }

  async processFrame(f) {
    const t0 = performance.now();
    const st = this.stats;
    st.latency = Date.now() - f.t;
    this.lastFrame = f;

    const bitmap = await createImageBitmap(new Blob([f.jpeg], { type: 'image/jpeg' }));

    const n = f.dw * f.dh;
    if (!this.irImg || this.irImg.width !== f.dw) {
      this.irImg = new ImageData(f.dw, f.dh);
      this.depthImg = new ImageData(f.dw, f.dh);
      this.irCanvas.width = this.depthCanvas.width = f.dw;
      this.irCanvas.height = this.depthCanvas.height = f.dh;
    }
    const ir32 = new Uint32Array(this.irImg.data.buffer);
    const d32 = new Uint32Array(this.depthImg.data.buffer);
    let valid = 0;
    for (let i = 0; i < n; i++) {
      const g = irLut[f.ir[i]];
      ir32[i] = 0xff000000 | (g << 16) | (g << 8) | g;
      const d = f.depth[i];
      d32[i] = depthLut[d];
      if (d) valid++;
    }
    st.valid = valid / n;
    this.irCanvas.getContext('2d').putImageData(this.irImg, 0, 0);
    this.depthCanvas.getContext('2d').putImageData(this.depthImg, 0, 0);
    st.decodeMs = performance.now() - t0;

    const now = performance.now();
    if (S.poseSource !== 'off' && this.landmarker && this.info) {
      const src = S.poseSource === 'color' ? this.poseInput(bitmap, bitmap.width, bitmap.height) : this.poseInput(this.irCanvas, f.dw, f.dh);
      const ts = Math.max(this.lastPoseTs + 1, Math.round(now));
      this.lastPoseTs = ts;
      const p0 = performance.now();
      const res = this.landmarker.detectForVideo(src, ts);
      st.poseMs = performance.now() - p0;
      const grid =
        S.poseSource === 'color'
          ? { data: f.zdepth, w: f.zw, h: f.zh, K: this.info.zdepth }
          : { data: f.depth, w: f.dw, h: f.dh, K: this.info.depth };
      const [fx, fy] = [this.fx, this.fy];
      // flip landmarks back so joints + depth lookups stay in the sensor's own image coordinates
      const landmarks = res.landmarks.map((lms) => lms.map((lm) => ({ ...lm, x: fx ? 1 - lm.x : lm.x, y: fy ? 1 - lm.y : lm.y })));
      this.people = liftPeople(landmarks, grid);
      for (const p of this.people) {
        for (const j of p.joints) if (j.p3 && !j.rejected) j.w = toWorld(this.worldPose, j.p3);
        p.centerCam = torsoCenter(p.joints, 'p3');
        p.center = torsoCenter(p.joints, 'w');
      }
      const all = this.tracker.update(this.people, now);
      this.tracks = all.filter((t) => t.confirmed && now - t.lastSeen <= 150);
      // only confirmed tracks go to fusion (filters one-frame ghosts)
      const confirmed = new Set(this.tracks.map((t) => t.id));
      this.latest = { t: now, people: this.people.filter((p) => confirmed.has(p.trackId)) };
      this.seq++;
      for (const p of this.people) {
        if (p.dist == null) continue;
        const hist = this.torsoHist.get(p.trackId) ?? [];
        hist.push(p.dist);
        if (hist.length > HISTORY) hist.shift();
        this.torsoHist.set(p.trackId, hist);
      }
      for (const id of this.torsoHist.keys()) if (!all.some((t) => t.id === id)) this.torsoHist.delete(id);
      for (const id of this.globalIds.keys()) if (!all.some((t) => t.id === id)) this.globalIds.delete(id);
    } else {
      this.people = [];
      this.tracks = [];
      this.latest = null;
    }

    if (this.probe) {
      const z = sampleDepth(f.depth, f.dw, f.dh, this.probe.x * f.dw, this.probe.y * f.dh, 0);
      this.probeHist.push(z);
      if (this.probeHist.length > HISTORY) this.probeHist.shift();
    }

    this.draw(bitmap);
    bitmap.close();
    fuseStep();
  }

  // ---- drawing

  /**
   * Joints as normalised coordinates in the feed being shown, with the display flips applied.
   * Joints come from the pose image (color, or IR = depth image). For the other camera they are
   * re-projected from their 3D position, ignoring the ~5 cm between the Kinect's color and depth
   * cameras, so that overlay can be off by a few pixels, and joints without depth are hidden.
   */
  inFeed(joints) {
    const poseImg = S.poseSource === 'color' ? 'color' : 'depth';
    const feedImg = this.feed === 'color' ? 'color' : 'depth';
    let out = joints;
    if (poseImg !== feedImg) {
      const K = this.info?.[feedImg];
      if (!K) return joints.map((j) => ({ ...j, vis: 0 }));
      out = joints.map((j) =>
        j.p3 && !j.rejected && j.p3.z > 0
          ? { ...j, x: (K.fx * (j.p3.x / j.p3.z) + K.cx) / K.w, y: (K.fy * (j.p3.y / j.p3.z) + K.cy) / K.h }
          : { ...j, vis: 0 },
      );
    }
    const [fx, fy] = [this.fx, this.fy];
    return fx || fy ? out.map((j) => ({ ...j, x: fx ? 1 - j.x : j.x, y: fy ? 1 - j.y : j.y })) : out;
  }

  drawPeople(ctx) {
    const { width: w, height: hh } = ctx.canvas;
    const style = { near: S.near, far: S.far };
    const lw = Math.max(2, w / 250);
    if (S.smooth) {
      for (const t of this.tracks) {
        const gid = this.globalIds.get(t.id);
        const j = this.inFeed(t.joints);
        drawSkeleton(ctx, j, w, hh, colorForId(gid), { ...style, lineWidth: lw });
        drawLabel(ctx, j, `#${gid ?? '?'}${t.dist != null ? `  ${t.dist.toFixed(2)} m` : ''}`, colorForId(gid), w, hh);
      }
    } else {
      for (const p of this.people) {
        drawSkeleton(ctx, this.inFeed(p.joints), w, hh, colorForId(this.globalIds.get(p.trackId)), { ...style, lineWidth: lw * 0.7 });
      }
    }
  }

  drawProbe(ctx) {
    if (!this.probe) return;
    const { width: w, height: hh } = ctx.canvas;
    const x = (this.fx ? 1 - this.probe.x : this.probe.x) * w;
    const y = (this.fy ? 1 - this.probe.y : this.probe.y) * hh;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x - 9, y);
    ctx.lineTo(x + 9, y);
    ctx.moveTo(x, y - 9);
    ctx.lineTo(x, y + 9);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 4, 0, Math.PI * 2);
    ctx.stroke();
  }

  draw(bitmap) {
    const src = this.feed === 'color' ? bitmap : this.feed === 'ir' ? this.irCanvas : this.depthCanvas;
    const c = this.ctx;
    if (c.canvas.width !== src.width || c.canvas.height !== src.height) {
      c.canvas.width = src.width;
      c.canvas.height = src.height;
    }
    this.drawOriented(c, src, src.width, src.height);
    if (S.poseSource !== 'off') this.drawPeople(c);
    if (this.feed !== 'color') this.drawProbe(c);
    drawPicks(this, c);
  }

  // ---- stats

  statLines() {
    const st = this.stats;
    const L = [];
    if (!this.connected) {
      L.push(`${this.name}  not connected (ws :${this.port})`);
      L.push(`  start: npm run kinect -- --serial <SN> --port ${this.port}`);
      return L;
    }
    if (!this.info) return [`${this.name}  waiting for bridge… (ws :${this.port})`];
    L.push(`${this.name}  SN ${this.info.serial}  ${st.fps} fps  ${st.mbps.toFixed(1)} MB/s  ${st.latency.toFixed(0)} ms`);
    const pose = S.poseSource === 'off' ? 'off' : this.landmarker ? `${st.poseMs.toFixed(1)} ms` : 'loading…';
    L.push(`  pose ${pose}  ·  depth ${(st.valid * 100).toFixed(0)}% valid  ·  decode ${st.decodeMs.toFixed(1)} ms`);
    for (const t of this.tracks) {
      const s = sigma(this.torsoHist.get(t.id) ?? []);
      L.push(`  #${this.globalIds.get(t.id) ?? '?'}  ${t.dist != null ? `${t.dist.toFixed(2)} m from cam` : 'no depth'}${s ? `  torso σ ${(s.sd * 1000).toFixed(0)} mm` : ''}`);
    }
    if (this.probe) {
      const s = sigma(this.probeHist);
      const n = this.probeHist.length;
      const pct = n ? Math.round((this.probeHist.filter((z) => z != null).length / n) * 100) : 0;
      L.push(s ? `  probe ${s.mean.toFixed(3)} m  σ ${(s.sd * 1000).toFixed(1)} mm  (${pct}% valid)` : `  probe no depth (${pct}% valid)`);
    }
    return L;
  }
}

const cams = PORTS.map((port, i) => new KinectCam(i, port));

function ensurePoseAll() {
  clearTimeout(ensurePoseAll.timer); // sliders fire continuously while dragging
  ensurePoseAll.timer = setTimeout(() => cams.forEach((c) => c.ensurePose()), 300);
}

// ---------------------------------------------------------------- auto-align

let align = null; // { i, pairs, until, lastMsg }

function startAlign(i) {
  if (!cams[0].latest || !cams[i].latest) {
    setStatus(`${cams[0].name} and ${cams[i].name} both need to be running with pose on to align.`, true);
    return;
  }
  align = { i, pairs: [], until: performance.now() + 10000, lastMsg: 0 };
  setStatus(`Aligning ${cams[i].name} to ${cams[0].name}: have ONE person walk around where both see them…`);
}

function collectAlign(now) {
  const ref = cams[0];
  const tgt = cams[align.i];
  const fresh = (c) => c.latest && now - c.latest.t < 100;
  if (fresh(ref) && fresh(tgt)) {
    const a = ref.latest.people.filter((p) => p.center);
    const b = tgt.latest.people.filter((p) => p.centerCam);
    if (a.length === 1 && b.length === 1) align.pairs.push({ a: a[0].center, b: apply(tgt.worldPose.level, b[0].centerCam) });
  }
  if (now < align.until) {
    if (now - align.lastMsg > 1000) {
      align.lastMsg = now;
      setStatus(`Aligning ${tgt.name}: ${align.pairs.length} samples… ${Math.ceil((align.until - now) / 1000)}s (one person, keep walking)`);
    }
    return;
  }
  const { pairs } = align;
  align = null;
  if (pairs.length < 30) {
    setStatus(`Alignment failed: only ${pairs.length} samples where exactly one person had depth in both Kinects.`, true);
    return;
  }
  const r = solveYawTranslation(pairs);
  if (r.spread < 0.3) {
    setStatus(`Alignment failed: the person barely moved (${r.spread.toFixed(2)} m spread). Walk around more.`, true);
    return;
  }
  const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
  Object.assign(tgt.extr, { x: round(r.x, 2), y: round(r.y, 2), z: round(r.z, 2), yaw: round(r.yaw, 1) });
  tgt.updatePose();
  tgt.save();
  bumpControls();
  setStatus(
    `${tgt.name} aligned from ${pairs.length} samples: yaw ${r.yaw.toFixed(1)}°, offset x ${r.x.toFixed(2)} y ${r.y.toFixed(2)} z ${r.z.toFixed(2)} m, fit error ${(r.rms * 100).toFixed(0)} cm`,
  );
}

// ---------------------------------------------------------------- point calibration
// Click the same real-world spots in Kinect 1 and Kinect N (in the same order). Each click takes
// the 3D point under it from that Kinect's depth; with 3+ pairs the full placement of Kinect N
// (position, yaw, tilt, roll) is solved so its points land on Kinect 1's, and updates live.
// Kinect 1's own tilt / roll still define "level", so set those by hand first.

let pick = null; // { i, pts: { [camIndex]: [{ img, x, y, p3 }] }, fit }
const MIN_AREA = 0.15; // m², largest triangle the points must span (3 points in a line can't fix a rotation)

const picking = (cam) => pick && (cam.index === 0 || cam.index === pick.i);

function startPick(i) {
  pick = { i, pts: { 0: [], [i]: [] }, fit: null };
  // Pick in color (easiest to spot matching features); d / i / c still switch views while picking.
  // Points keep the camera they were clicked in. The color camera sits ~5 cm from the IR/depth one,
  // so with IR pose a color-picked placement can be off by a few cm (pickLines() says so).
  for (const c of [cams[0], cams[i]]) c.set('feed', 'color');
  setStatus(`Point calibration: click a spot in ${cams[0].name}, then the same spot in ${cams[i].name}. 4–6 spread-out pairs is ideal.`);
}

function stopPick() {
  pick = null;
  setStatus('Point calibration off');
}

function clearPick() {
  if (!pick) return;
  pick.pts = { 0: [], [pick.i]: [] };
  pick.fit = null;
}

function addPick(cam, pt) {
  const hit = cam.pointAt(pt);
  if (!hit) {
    setStatus(`${cam.name}: no depth at that spot. Pick a flat, non-shiny surface (floor marks work well).`, true);
    return;
  }
  pick.pts[cam.index].push({ ...pt, ...hit });
  solvePick();
}

function undoPick(cam) {
  pick.pts[cam.index].pop();
  solvePick();
}

function maxTriangleArea(ps) {
  let best = 0;
  for (let i = 0; i < ps.length; i++)
    for (let j = i + 1; j < ps.length; j++)
      for (let k = j + 1; k < ps.length; k++) {
        const u = { x: ps[j].x - ps[i].x, y: ps[j].y - ps[i].y, z: ps[j].z - ps[i].z };
        const v = { x: ps[k].x - ps[i].x, y: ps[k].y - ps[i].y, z: ps[k].z - ps[i].z };
        best = Math.max(best, Math.hypot(u.y * v.z - u.z * v.y, u.z * v.x - u.x * v.z, u.x * v.y - u.y * v.x) / 2);
      }
  return best;
}

function solvePick() {
  const ref = cams[0];
  const tgt = cams[pick.i];
  const A = pick.pts[0];
  const B = pick.pts[pick.i];
  const n = Math.min(A.length, B.length);
  pick.fit = null;
  if (n < 3) return;
  const pairs = Array.from({ length: n }, (_, k) => ({ a: toWorld(ref.worldPose, A[k].p3), b: B[k].p3 }));
  const area = maxTriangleArea(pairs.map((p) => p.a));
  if (area < MIN_AREA) {
    pick.fit = { error: `points too close together or in a line (${area.toFixed(2)} m²), spread them out` };
    return;
  }
  const r = solveRigid(pairs);
  const e = rotationToEuler(r.R);
  const wrap = (d) => ((((d + 180) % 360) + 360) % 360) - 180;
  const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
  tgt.extr = {
    x: round(r.t.x, 3),
    y: round(r.t.y, 3),
    z: round(r.t.z, 3),
    yaw: round(e.yaw, 2),
    pitch: round(e.pitch, 2),
    roll: round(wrap(e.roll - (tgt.upsideDown ? 180 : 0)), 2),
  };
  tgt.updatePose();
  tgt.save();
  bumpControls();
  pick.fit = { rms: r.rms, residuals: r.residuals };
}

function pickLines() {
  const A = pick.pts[0];
  const B = pick.pts[pick.i];
  const L = [`point calib  ${cams[0].name} ↔ ${cams[pick.i].name}   ${A.length} / ${B.length} points`];
  L.push('  click the same spot in each view, in order · right-click = undo · Esc = done');
  const f = pick.fit;
  const colorPts = [...A, ...B].some((p) => p.img === 'color');
  if (colorPts && S.poseSource !== 'color') L.push('  picked in color, pose on IR: expect a few cm of offset (color cam is ~5 cm from IR)');
  if (f?.error) L.push(`  ${f.error}`);
  else if (f) {
    L.push(`  fit error ${(f.rms * 100).toFixed(1)} cm rms   (applied to ${cams[pick.i].name})`);
    f.residuals.forEach((r, k) => L.push(`    pair ${k + 1}  ${(r * 100).toFixed(1)} cm${r > Math.max(0.05, 2 * f.rms) ? '  ← check this one' : ''}`));
  } else L.push('  need 3+ pairs');
  return L;
}

function drawPicks(cam, ctx) {
  if (!picking(cam)) return;
  const { width: w, height: hh } = ctx.canvas;
  const sz = Math.max(8, w / 80);
  ctx.font = `600 ${Math.round(sz * 1.6)}px system-ui, sans-serif`;
  ctx.lineWidth = Math.max(1.5, w / 600);
  pick.pts[cam.index].forEach((pt, k) => {
    const q = cam.feedPos(pt);
    if (!q) return;
    const [x, y] = [q.x * w, q.y * hh];
    const color = PERSON_COLORS[k % PERSON_COLORS.length];
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x - sz, y);
    ctx.lineTo(x + sz, y);
    ctx.moveTo(x, y - sz);
    ctx.lineTo(x, y + sz);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, sz * 0.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillText(String(k + 1), x + sz * 0.7, y - sz * 0.7);
  });
}

// keys: d / i / c switch every tile's feed; Esc ends point calibration
addEventListener('keydown', (e) => {
  if (e.target.closest?.('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) return;
  const feed = { d: 'depth', i: 'ir', c: 'color' }[e.key.toLowerCase()];
  if (feed) cams.forEach((c) => c.set('feed', feed));
  else if (e.key === 'Escape' && pick) stopPick();
});

// ---------------------------------------------------------------- fusion + top-down

const world = new WorldTracker();
let worldTracks = [];

const topCanvas = $('top');
const topCtx = topCanvas.getContext('2d');
new ResizeObserver(() => {
  const dpr = window.devicePixelRatio || 1;
  topCanvas.width = Math.round(topCanvas.clientWidth * dpr);
  topCanvas.height = Math.round(topCanvas.clientHeight * dpr);
  topDirty = true;
}).observe(topCanvas);

// Fusion runs as frames arrive (plus a timer), not on requestAnimationFrame: browsers pause rAF in
// hidden / covered windows, and the projector output (kinect-output.html) must keep updating.
// Publish to the Lunar wall on the same browser origin.
const outChannel = new BroadcastChannel(CHANNEL);
let lastFuse = 0;
let topDirty = true;

function fuseStep() {
  const now = performance.now();
  const active = cams.filter((c) => c.latest && now - c.latest.t < 250);
  const fresh = active.filter((c) => c.seq !== c.fusedSeq);
  // fuse once every running camera has a new frame (or after 45 ms, so one slow camera can't stall it)
  const due = fresh.length > 0 && (fresh.length === active.length || now - lastFuse > 45);
  if (!due && now - lastFuse < 500) return;
  lastFuse = now;
  for (const c of active) c.fusedSeq = c.seq;

  const dets = [];
  for (const c of active) for (const p of c.latest.people) if (p.center) dets.push({ cam: c.index, camera: c, person: p });
  const merged = fuse(dets, S.fuseDist);
  world.update(merged, now);
  for (const m of merged) for (const d of m.members) d.camera.globalIds.set(d.person.trackId, m.globalId);
  if (align) collectAlign(now);

  worldTracks = world.tracks.filter((t) => now - t.lastSeen <= 200);
  topDirty = true;
  const frame = kinectPoseFrame({
    t: Date.now(),
    cams: active.map((c) => ({ index: c.index, t: c.worldPose.t })),
    people: worldTracks.map((t) => ({
      id: t.id,
      cams: t.cams,
      center: t.center,
      joints: t.joints.map((j) => (j.p3 ? [j.p3.x, j.p3.y, j.p3.z, j.vis] : null)),
    })),
  });
  if (frame) outChannel.postMessage(frame);
}
setInterval(fuseStep, 50);

function drawTopLoop() {
  requestAnimationFrame(drawTopLoop);
  if (!topDirty) return;
  topDirty = false;
  drawTop(topCtx, topCanvas.width, topCanvas.height, {
    cams: cams.filter((c) => c.info).map((c) => ({ index: c.index, pose: c.worldPose, halfFov: c.halfFov })),
    tracks: worldTracks,
    far: S.far,
  });
}
requestAnimationFrame(drawTopLoop);

// ---------------------------------------------------------------- stats

setInterval(() => {
  const L = [];
  for (const c of cams) {
    c.stats.fps = c.stats.frames * 2;
    c.stats.mbps = (c.stats.bytes * 2) / 1e6;
    c.stats.frames = c.stats.bytes = 0;
    L.push(...c.statLines(), '');
  }
  L.push(`world  ${worldTracks.length} ${worldTracks.length === 1 ? 'person' : 'people'}  (Y = below ${cams[0].name}, level)`);
  for (const t of worldTracks) {
    const c = t.center;
    L.push(`  #${t.id}  x ${c.x.toFixed(2)}  z ${c.z.toFixed(2)}  y ${c.y.toFixed(2)} m   ${t.cams.map((i) => `K${i + 1}`).join('+')}`);
  }
  if (pick) L.push('', ...pickLines());
  else L.push('', 'click a depth / IR feed to probe, right-click clears', 'keys: d / i / c = all feeds depth / IR / color');
  $('stats').textContent = L.join('\n');
}, 500);

// ---------------------------------------------------------------- controls

function GlobalControls() {
  const on = (key, after) => (v) => {
    S[key] = v;
    after?.();
  };
  const allExposure = () => cams.forEach((c) => c.sendExposure());
  useControls('Pose', {
    'pose source': {
      value: S.poseSource,
      options: { color: 'color', 'IR (works in the dark)': 'ir', off: 'off' },
      onChange: on('poseSource', () => cams.forEach((c) => c.tracker.tracks.splice(0))),
    },
    model: { value: S.poseModel, options: ['lite', 'full', 'heavy'], onChange: on('poseModel', ensurePoseAll) },
    'max people': { value: S.numPoses, min: 1, max: 16, step: 1, onChange: on('numPoses', ensurePoseAll), hint: 'Per Kinect. More = slower pose' },
    confidence: { value: S.poseConf, min: 0.1, max: 0.95, step: 0.05, onChange: on('poseConf', ensurePoseAll) },
    smoothing: { value: S.smooth, onChange: on('smooth') },
    'merge radius (m)': {
      value: S.fuseDist,
      min: 0.2,
      max: 2,
      step: 0.05,
      onChange: on('fuseDist'),
      hint: 'Detections from different Kinects closer than this on the floor are the same person',
    },
  });
  useControls('Color exposure (all)', {
    mode: {
      value: S.expMode,
      options: { 'flicker-free (30 fps)': 'semi', 'auto (15 fps in low light)': 'auto', manual: 'manual' },
      onChange: on('expMode', allExposure),
    },
    'exposure ms': { value: S.expMs, min: 1, max: 66, step: 1, onChange: on('expMs', allExposure), hint: 'Over ~33 ms drops to 15 fps' },
    'analog gain': { value: S.expGain, min: 1, max: 4, step: 0.1, onChange: on('expGain', allExposure), hint: 'manual mode only' },
    'auto compensation': { value: S.expComp, min: -2, max: 2, step: 0.25, onChange: on('expComp', allExposure), hint: 'auto mode only' },
  });
  useControls(
    'Display',
    {
      'IR max': { value: S.irMax, min: 200, max: 30000, step: 100, onChange: on('irMax', buildIrLut), hint: 'IR value shown as white (also the pose input)' },
      'IR gamma': { value: S.irGamma, min: 0.2, max: 1.5, step: 0.05, onChange: on('irGamma', buildIrLut) },
      near: { value: S.near, min: 0, max: 4, step: 0.1, onChange: on('near', buildDepthLut) },
      far: { value: S.far, min: 1, max: 8, step: 0.1, onChange: on('far', buildDepthLut) },
    },
    { collapsed: true },
  );
  return null;
}

function CamFolder({ cam, rev }) {
  const k = (s) => `k${cam.index}_${s}`;
  const on = (key) => (v, _p, ctx) => {
    if (!ctx?.initial) cam.set(key, v);
  };
  const ex = (key, label, min, max, step, extra = {}) => ({ label, value: cam.extr[key], min, max, step, onChange: on(key), ...extra });
  const placeOpts = {
    reset: () => {
      cam.extr = { ...DEFAULT_EXTRINSICS };
      cam.updatePose();
      cam.save();
      bumpControls();
    },
  };
  if (cam.index > 0) placeOpts[`auto-align to ${cams[0].name}`] = () => startAlign(cam.index);

  const [, set] = useControls(
    `${cam.name} (:${cam.port})`,
    () => ({
      [k('mirror')]: { label: 'mirror view', value: cam.mirror, onChange: on('mirror') },
      [k('flipY')]: { label: 'flip vertical', value: cam.flipY, onChange: on('flipY') },
      [k('upsideDown')]: { label: 'upside down', value: cam.upsideDown, onChange: on('upsideDown'), hint: 'Rotates view + pose input 180° and the 3D' },
      [k('pitch')]: ex('pitch', 'tilt down °', -30, 90, 0.5, { hint: 'Angle below horizontal' }),
      [k('roll')]: ex('roll', 'roll °', -180, 180, 0.5),
      [k('yaw')]: ex('yaw', 'yaw °', -180, 180, 0.5),
      [k('x')]: ex('x', 'x (m) →', -20, 20, 0.01),
      [k('y')]: ex('y', 'y (m) ↓', -5, 5, 0.01),
      [k('z')]: ex('z', 'z (m) fwd', -20, 20, 0.01),
      [k('place')]: buttonGroup({ label: 'placement', opts: placeOpts }),
      ...(cam.index > 0
        ? {
            [k('pick')]: buttonGroup({
              label: 'point calib',
              opts: { 'pick points': () => startPick(cam.index), done: () => stopPick(), clear: () => clearPick() },
            }),
          }
        : {}),
    }),
    { collapsed: cam.index > 1 },
  );

  // re-sync when code changes the camera (saved settings loaded, auto-align, reset)
  useEffect(() => {
    if (!rev) return;
    set({
      [k('mirror')]: cam.mirror,
      [k('flipY')]: cam.flipY,
      [k('upsideDown')]: cam.upsideDown,
      ...Object.fromEntries(Object.keys(DEFAULT_EXTRINSICS).map((key) => [k(key), cam.extr[key]])),
    });
  }, [rev]);
  return null;
}

function Controls() {
  const [rev, setRev] = useState(0);
  useEffect(() => {
    bumpControls = () => setRev((r) => r + 1);
  }, []);
  return h(
    Fragment,
    null,
    h(Leva, {
      titleBar: { title: 'Kinect v2', drag: true },
      hideCopyButton: true,
      theme: { sizes: { rootWidth: '320px', controlWidth: '55%' } },
    }),
    h(GlobalControls),
    ...cams.map((cam) => h(CamFolder, { key: cam.index, cam, rev })),
  );
}
createRoot($('leva')).render(h(Controls));
ensurePoseAll();
