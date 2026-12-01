#!/usr/bin/env bash
# Builds libfreenect2 into vendor/ and the kinect-bridge into native/build/ (macOS, Homebrew).
set -euo pipefail
cd "$(dirname "$0")/.."

brew install libusb glfw jpeg-turbo pkgconf cmake

if [ ! -d vendor/libfreenect2 ]; then
  git clone --depth 1 https://github.com/OpenKinect/libfreenect2.git vendor/libfreenect2
fi
mkdir -p vendor/libfreenect2/build
(
  cd vendor/libfreenect2/build
  cmake .. -DCMAKE_POLICY_VERSION_MINIMUM=3.5 -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_INSTALL_PREFIX=../install -DENABLE_CUDA=OFF -DBUILD_OPENNI2_DRIVER=OFF
  make -j8 install
)
make -C native
echo "Done. Test the sensor with: vendor/libfreenect2/build/bin/Protonect gl"
