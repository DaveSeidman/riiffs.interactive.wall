// kinect-bridge: Kinect v2 (libfreenect2) -> length-prefixed binary messages on stdout.
//
// Each message on stdout is  [u32 length][payload]. Payloads:
//   'J' + JSON text        device info + intrinsics (sent once at start)
//   'F' + frame            see layout below
//
// Frame layout (little-endian, 32-byte header):
//    0  u8  'F', u8[3] pad
//    4  u32 seq
//    8  f64 timestamp (ms since epoch, when the frame was received)
//   16  u16 dw, dh        depth / IR size (512 x 424)
//   20  u16 zw, zh        "color depth" size (depth resampled into the color camera)
//   24  u16 cw, ch        color JPEG size
//   28  u32 jpegLen
//   32  u16 depth[dw*dh]  undistorted depth, mm (0 = invalid)
//       u16 ir[dw*dh]     undistorted IR amplitude
//       u16 zdepth[zw*zh] depth as seen from the color camera, mm (0 = none)
//       u8  jpeg[jpegLen] color image
//
// Kinect v2 images are mirrored; everything here is flipped back so pixels and intrinsics
// follow the normal camera convention (X right, Y down, Z forward).
//
// libfreenect2 logs to stdout, so fd 1 is redirected to stderr and frames go to a private dup.
//
// stdin takes one command per line (applied between frames):
//   exposure auto [compensation -2..2]
//   exposure semi <pseudo ms>          flicker-free; ~30 keeps 30 fps, auto drops to 15 in low light
//   exposure manual <ms> <gain 1..4>

#include <libfreenect2/frame_listener_impl.h>
#include <libfreenect2/libfreenect2.hpp>
#include <libfreenect2/logger.h>
#include <libfreenect2/packet_pipeline.h>
#include <libfreenect2/registration.h>
#include <turbojpeg.h>

#include <atomic>
#include <chrono>
#include <cmath>
#include <csignal>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <iostream>
#include <mutex>
#include <sstream>
#include <thread>
#include <string>
#include <unistd.h>
#include <vector>

using libfreenect2::Frame;

static std::atomic<bool> running{true};
static int outFd = -1;

static void onSignal(int) { running = false; }

static std::mutex cmdMutex;
static std::vector<std::string> cmdQueue;

static void applyCommand(libfreenect2::Freenect2Device *dev, const std::string &line) {
  std::istringstream in(line);
  std::string what, mode;
  in >> what >> mode;
  if (what != "exposure") {
    fprintf(stderr, "kinect-bridge: unknown command '%s'\n", line.c_str());
    return;
  }
  float a = 0, b = 1;
  in >> a >> b;
  if (mode == "auto") dev->setColorAutoExposure(std::max(-2.f, std::min(2.f, a)));
  else if (mode == "semi" && a > 0) dev->setColorSemiAutoExposure(std::min(640.f, a));
  else if (mode == "manual" && a > 0) dev->setColorManualExposure(std::min(66.f, a), std::max(1.f, std::min(4.f, b)));
  else {
    fprintf(stderr, "kinect-bridge: bad exposure command '%s'\n", line.c_str());
    return;
  }
  fprintf(stderr, "kinect-bridge: %s\n", line.c_str());
}

class StderrLogger : public libfreenect2::Logger {
 public:
  explicit StderrLogger(Level l) { level_ = l; }
  void log(Level level, const std::string &msg) override {
    if (level > level_) return;
    fprintf(stderr, "[%s] %s\n", level2str(level).c_str(), msg.c_str());
  }
};

static bool writeAll(const void *data, size_t len) {
  const uint8_t *p = static_cast<const uint8_t *>(data);
  while (len) {
    ssize_t n = write(outFd, p, len);
    if (n <= 0) return false;
    p += n;
    len -= size_t(n);
  }
  return true;
}

static bool sendMessage(const std::vector<uint8_t> &payload) {
  uint32_t len = uint32_t(payload.size());
  return writeAll(&len, 4) && writeAll(payload.data(), payload.size());
}

template <typename T>
static void put(std::vector<uint8_t> &buf, size_t off, T v) {
  memcpy(buf.data() + off, &v, sizeof(T));
}

static int argInt(int argc, char **argv, const char *name, int def) {
  for (int i = 1; i + 1 < argc; i++)
    if (!strcmp(argv[i], name)) return atoi(argv[i + 1]);
  return def;
}

static std::string argStr(int argc, char **argv, const char *name, const std::string &def) {
  for (int i = 1; i + 1 < argc; i++)
    if (!strcmp(argv[i], name)) return argv[i + 1];
  return def;
}

static inline uint16_t toMm(float v) {
  if (!std::isfinite(v) || v <= 0) return 0;
  return v > 65535.f ? 65535 : uint16_t(v + 0.5f);
}

int main(int argc, char **argv) {
  if (argc > 1 && (!strcmp(argv[1], "-h") || !strcmp(argv[1], "--help"))) {
    fprintf(stderr,
            "usage: kinect-bridge [--pipeline gl|cl|cpu] [--serial S] [--color-scale 2]\n"
            "                     [--zdepth-scale 3] [--quality 80] [--exposure 'semi 30'] [--max-depth 4.5]\n"
            "       kinect-bridge --list   (print connected serials)\n");
    return 0;
  }
  const std::string pipelineName = argStr(argc, argv, "--pipeline", "gl");
  const std::string wantSerial = argStr(argc, argv, "--serial", "");
  const int cs = std::max(1, argInt(argc, argv, "--color-scale", 2));   // color JPEG downscale
  const int zs = std::max(1, argInt(argc, argv, "--zdepth-scale", 3));  // color-space depth downscale
  const int quality = argInt(argc, argv, "--quality", 80);
  const std::string exposure = argStr(argc, argv, "--exposure", "semi 30");
  // libfreenect2 drops depth beyond 4.5 m by default; the sensor returns usable (noisier) depth to ~8 m
  const float maxDepth = std::max(1.0f, (float)atof(argStr(argc, argv, "--max-depth", "4.5").c_str()));

  outFd = dup(STDOUT_FILENO);
  dup2(STDERR_FILENO, STDOUT_FILENO);
  signal(SIGINT, onSignal);
  signal(SIGTERM, onSignal);
  signal(SIGPIPE, SIG_IGN);

  StderrLogger logger(libfreenect2::Logger::Warning);
  libfreenect2::setGlobalLogger(&logger);

  libfreenect2::Freenect2 ctx;
  const int nDevices = ctx.enumerateDevices();
  if (argc > 1 && !strcmp(argv[1], "--list")) {
    for (int i = 0; i < nDevices; i++) fprintf(stderr, "%s\n", ctx.getDeviceSerialNumber(i).c_str());
    return 0;
  }
  if (nDevices == 0) {
    fprintf(stderr, "kinect-bridge: no Kinect v2 found\n");
    return 2;
  }
  const std::string serial = wantSerial.empty() ? ctx.getDefaultDeviceSerialNumber() : wantSerial;

  libfreenect2::PacketPipeline *pipeline = nullptr;
  if (pipelineName == "cpu") pipeline = new libfreenect2::CpuPacketPipeline();
#ifdef LIBFREENECT2_WITH_OPENCL_SUPPORT
  else if (pipelineName == "cl") pipeline = new libfreenect2::OpenCLPacketPipeline();
#endif
  else pipeline = new libfreenect2::OpenGLPacketPipeline();

  libfreenect2::Freenect2Device *dev = ctx.openDevice(serial, pipeline);
  if (!dev) {
    fprintf(stderr, "kinect-bridge: failed to open %s\n", serial.c_str());
    return 3;
  }

  libfreenect2::SyncMultiFrameListener listener(Frame::Color | Frame::Ir | Frame::Depth);
  libfreenect2::FrameMap frames;
  dev->setColorFrameListener(&listener);
  dev->setIrAndDepthFrameListener(&listener);
  {
    libfreenect2::Freenect2Device::Config cfg; // defaults: bilateral + edge-aware filters on
    cfg.MinDepth = 0.5f;
    cfg.MaxDepth = maxDepth;
    dev->setConfiguration(cfg);
  }
  if (!dev->start()) {
    fprintf(stderr, "kinect-bridge: failed to start device\n");
    return 4;
  }

  applyCommand(dev, "exposure " + exposure);
  std::thread([] {
    std::string line;
    while (std::getline(std::cin, line)) {
      std::lock_guard<std::mutex> lock(cmdMutex);
      cmdQueue.push_back(line);
    }
  }).detach();

  const auto ir = dev->getIrCameraParams();
  const auto col = dev->getColorCameraParams();
  libfreenect2::Registration reg(ir, col);

  const int DW = 512, DH = 424, CW0 = 1920, CH0 = 1080;
  const int CW = CW0 / cs, CH = CH0 / cs, ZW = CW0 / zs, ZH = CH0 / zs;

  {
    char json[1024];
    snprintf(json, sizeof json,
             "{\"serial\":\"%s\",\"firmware\":\"%s\",\"pipeline\":\"%s\","
             "\"depth\":{\"w\":%d,\"h\":%d,\"fx\":%.4f,\"fy\":%.4f,\"cx\":%.4f,\"cy\":%.4f},"
             "\"color\":{\"w\":%d,\"h\":%d,\"fx\":%.4f,\"fy\":%.4f,\"cx\":%.4f,\"cy\":%.4f},"
             "\"zdepth\":{\"w\":%d,\"h\":%d,\"fx\":%.4f,\"fy\":%.4f,\"cx\":%.4f,\"cy\":%.4f}}",
             serial.c_str(), dev->getFirmwareVersion().c_str(), pipelineName.c_str(),
             DW, DH, ir.fx, ir.fy, DW - ir.cx, ir.cy,
             CW, CH, col.fx / cs, col.fy / cs, (CW0 - col.cx) / cs, col.cy / cs,
             ZW, ZH, col.fx / zs, col.fy / zs, (CW0 - col.cx) / zs, col.cy / zs);
    std::vector<uint8_t> msg(1 + strlen(json));
    msg[0] = 'J';
    memcpy(msg.data() + 1, json, strlen(json));
    if (!sendMessage(msg)) running = false;
    fprintf(stderr, "kinect-bridge: streaming %s (fw %s, %s pipeline)\n", serial.c_str(),
            dev->getFirmwareVersion().c_str(), pipelineName.c_str());
  }

  Frame undistorted(DW, DH, 4), registered(DW, DH, 4), irUnd(DW, DH, 4), bigdepth(CW0, CH0 + 2, 4);
  tjhandle tj = tjInitCompress();
  std::vector<uint8_t> rgb(size_t(CW) * CH * 3);
  unsigned char *jpegBuf = nullptr;
  unsigned long jpegSize = 0;
  std::vector<uint8_t> msg;
  uint32_t seq = 0;

  while (running) {
    if (!listener.waitForNewFrame(frames, 2000)) {
      fprintf(stderr, "kinect-bridge: no frames for 2 s\n");
      continue;
    }
    const double t = std::chrono::duration<double, std::milli>(
                         std::chrono::system_clock::now().time_since_epoch())
                         .count();
    Frame *color = frames[Frame::Color], *irF = frames[Frame::Ir], *depth = frames[Frame::Depth];

    {
      std::lock_guard<std::mutex> lock(cmdMutex);
      // only exposure commands exist, so the newest one wins (sliders send bursts)
      if (!cmdQueue.empty()) applyCommand(dev, cmdQueue.back());
      cmdQueue.clear();
    }

    reg.apply(color, depth, &undistorted, &registered, true, &bigdepth);
    reg.undistortDepth(irF, &irUnd);

    // color: downscale (box filter) + un-mirror -> RGB -> JPEG
    const bool bgr = color->format != Frame::RGBX;
    const uint8_t *src = color->data;
    const size_t stride = color->width * 4;
    for (int y = 0; y < CH; y++) {
      uint8_t *d = &rgb[size_t(y) * CW * 3];
      for (int x = 0; x < CW; x++, d += 3) {
        const int sx0 = CW0 - (x + 1) * cs;
        unsigned r = 0, g = 0, b = 0;
        for (int dy = 0; dy < cs; dy++) {
          const uint8_t *s = src + size_t(y * cs + dy) * stride + size_t(sx0) * 4;
          for (int dx = 0; dx < cs; dx++, s += 4) {
            if (bgr) { b += s[0]; g += s[1]; r += s[2]; }
            else { r += s[0]; g += s[1]; b += s[2]; }
          }
        }
        const unsigned n = cs * cs;
        d[0] = uint8_t(r / n);
        d[1] = uint8_t(g / n);
        d[2] = uint8_t(b / n);
      }
    }
    tjCompress2(tj, rgb.data(), CW, 0, CH, TJPF_RGB, &jpegBuf, &jpegSize, TJSAMP_420, quality,
                TJFLAG_FASTDCT);

    const size_t nD = size_t(DW) * DH, nZ = size_t(ZW) * ZH;
    msg.resize(32 + nD * 2 * 2 + nZ * 2 + jpegSize);
    memset(msg.data(), 0, 32);
    msg[0] = 'F';
    put<uint32_t>(msg, 4, seq++);
    put<double>(msg, 8, t);
    put<uint16_t>(msg, 16, DW);
    put<uint16_t>(msg, 18, DH);
    put<uint16_t>(msg, 20, ZW);
    put<uint16_t>(msg, 22, ZH);
    put<uint16_t>(msg, 24, CW);
    put<uint16_t>(msg, 26, CH);
    put<uint32_t>(msg, 28, uint32_t(jpegSize));

    uint16_t *outDepth = reinterpret_cast<uint16_t *>(msg.data() + 32);
    uint16_t *outIr = outDepth + nD;
    uint16_t *outZ = outIr + nD;
    const float *ud = reinterpret_cast<const float *>(undistorted.data);
    const float *ui = reinterpret_cast<const float *>(irUnd.data);
    for (int y = 0; y < DH; y++) {
      for (int x = 0; x < DW; x++) {
        const size_t s = size_t(y) * DW + (DW - 1 - x), d = size_t(y) * DW + x;
        outDepth[d] = toMm(ud[s]);
        const float v = ui[s];
        outIr[d] = v > 65535.f ? 65535 : v > 0 ? uint16_t(v) : 0;
      }
    }

    // bigdepth is 1920x1082 (one padding row top + bottom). Take the nearest valid depth in each
    // zs x zs block, which favours the foreground at silhouette edges.
    const float *bd = reinterpret_cast<const float *>(bigdepth.data) + CW0;
    for (int y = 0; y < ZH; y++) {
      for (int x = 0; x < ZW; x++) {
        float best = INFINITY;
        const int sx0 = CW0 - (x + 1) * zs;
        for (int dy = 0; dy < zs; dy++) {
          const float *row = bd + size_t(y * zs + dy) * CW0 + sx0;
          for (int dx = 0; dx < zs; dx++)
            if (std::isfinite(row[dx]) && row[dx] > 0 && row[dx] < best) best = row[dx];
        }
        outZ[size_t(y) * ZW + x] = toMm(best);
      }
    }
    memcpy(msg.data() + 32 + nD * 4 + nZ * 2, jpegBuf, jpegSize);

    listener.release(frames);
    if (!sendMessage(msg)) {
      fprintf(stderr, "kinect-bridge: output closed\n");
      running = false;
    }
  }

  dev->stop();
  dev->close();
  tjFree(jpegBuf);
  tjDestroy(tj);
  return 0;
}
