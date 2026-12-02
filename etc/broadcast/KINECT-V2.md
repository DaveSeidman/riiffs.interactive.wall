# Kinect v2 wall input

Lunar supports the libfreenect2 tracker from `zed-testing`. It runs MediaPipe on
infrared or color, converts detected joints to 3D from Kinect depth, and aligns
and fuses the sensors. In the studio, select **Kinect v2** to open its setup panel.

## Set up the tracker on a new Mac

Clone the `kinect-tracking` branch and use Node.js 24 and Homebrew. In the
repository root, run `npm ci` and `npm run dev` for the wall on port 8081.
The companion tracker under `kinect-tracker/` is the same tracker used by
the Kinect Testing and Kinect Output pages on port 5190.

In a separate terminal, build and start the tracker from the repository root.

```sh
cd kinect-tracker
npm ci
npm run kinect:setup
native/build/kinect-bridge --list
npm run kinect -- --serial YOUR_CAMERA_SERIAL --port 8767
```

Run `npm run dev` from `kinect-tracker/` in another terminal. Open
[Kinect Testing](http://localhost:5190/kinect.html) in Chrome and keep it
running. Use [Kinect Output](http://localhost:5190/kinect-output.html) to verify
the fused skeletons. For additional cameras, start one relay per camera on
ports 8765 and 8766 and keep each camera on its previous port when possible.

To carry over the existing calibration, copy `public/kinect-settings.json`
from the old tracker into `kinect-tracker/public/` before opening the page.
Copy `public/kinect-output.json` there too if the old tracker has a saved
output framing file. For existing wall cues and skeleton visibility, copy
`.env.local` and `.lunar-wall-settings.local.json` privately into the repository
root. Update the cue bind address and Stream Deck URLs for the new Mac.

## Open the wall output

If the existing tracker is already running with its pose feed on port 8770,
use it directly so its current camera alignment stays in effect:

- [Pulse output](http://localhost:8081/?mode=pulse&source=kinect&kinectFeed=8770&output)
- [Blush output](http://localhost:8081/?mode=blush&source=kinect&kinectFeed=8770&output)

Omit `output` to see tracking status and wall calibration controls. The existing
OBS and NDI route can capture either clean output URL.

To run the tracker in Lunar instead, use `npm run kinect:setup` on macOS. If
libfreenect2 is already built, use `make -C native LF2=/path/to/libfreenect2/install`.

```sh
native/build/kinect-bridge --list
npm run kinect -- --serial FIRST_SERIAL --port 8765
# In another terminal, if using a second Kinect:
npm run kinect -- --serial SECOND_SERIAL --port 8766
```

Use a separate relay per sensor. Existing relays can be reused. Select **Kinect
v2** or open `/?source=kinect&mode=blush&output` to use the embedded tracker.
For a single sensor or custom relay ports, add `&ports=8765` or the desired
comma-separated ports. Use **Kinect settings** to align the sensors and calibrate
the wall against the resulting world coordinates. Camera settings are saved per
serial and browser origin.

## Original input assessment

The existing Blush/Pulse renderer accepts fused world skeletons. Kinect v2 would replace the capture and pose source upstream of that interface. The Chrome → OBS → NDI route can remain the same.

## Proposed integration

A native bridge would read Kinect skeletons, attach camera serial numbers, frame timestamps and local body IDs, then send them over WebSocket to the tracker. Convert the SDK coordinate system to this project's X-right, Y-down, Z-forward metres, apply each camera's placement, and reuse world fusion and identity tracking.

Map the Kinect body joints into the existing 33-slot representation. Supply shoulders, elbows, wrists, hips, knees, ankles and head to the slots consumed by the effects. Represent unavailable joints with null positions and zero confidence. Convert tracking confidence explicitly and map SDK IDs to safe numeric IDs. The experience currently validates exactly 33 joint entries. Native SDK body tracking would supply the skeletons directly.

The bench would need a Kinect source adapter, connection UI, confidence handling and calibration inputs. Existing guided calibration assumes normalized image landmarks and ZED camera objects, so it needs adaptation too. A WebSocket receiver is required because BroadcastChannel only connects pages in the same browser origin.

## Host options

Microsoft's Kinect v2 SDK provides body tracking on Windows. Start with one Kinect and a compatible Windows PC, then feed skeletons to the Mac over the LAN. The official requirements include a dedicated USB 3.0 controller and powered sensor cabling. Validate the particular Windows version and USB controller before planning the installation. [Microsoft SDK requirements](https://www.microsoft.com/en-gb/download/details.aspx?id=44561)

libfreenect2 provides RGB, depth and RGB/depth registration across platforms, including macOS. Using it on the Mac would require a separate pose estimator such as the current MediaPipe pipeline, lifting landmarks through registered Kinect depth. Apple Silicon compatibility needs a hardware test. Its multi-device documentation calls for substantial USB bandwidth and separate controllers. [OpenKinect libfreenect2](https://github.com/OpenKinect/libfreenect2)

## Installation implications

The existing room spans roughly 43 ft by 20 ft. Test usable full-body depth at the intended distances before selecting mounts. Camera overlap, occlusion and depth validity must be measured with both sensors running. For multiple sensors, preserve timestamps and camera-local IDs and calibrate their poses into one room coordinate system. A shared center capture determines translation only. Add shared positions spread through the overlap to constrain yaw and assess residual errors.

The official Kinect v2 SDK supports one sensor per computer. Two SDK-based tracking feeds therefore require separate Windows hosts, or a different capture/body-tracking stack. Dedicated USB controllers alone do not remove this SDK limit. [Microsoft Kinect developer Q&A](https://download.microsoft.com/download/E/B/A/EBA3E93D-E02C-436A-AA9B-698129E521AF/Public%20QA%20Log%20Programming%20the%20Kinect%20for%20Windows%20v2%20Jump%20Start.pdf)

The original Windows SDK proposal above was an alternative. The current integration uses the libfreenect2 tracker.
