import React, { useEffect, useRef } from "react";
import { DEFAULT_OUTPUT, renderPoses } from "./render-poses.js";
import { WALL_OUTPUT_HEIGHT, WALL_OUTPUT_WIDTH } from "../experience/wall-output.js";

export default function KinectSkeletonOverlay({ engine }) {
  const canvas = useRef(null);
  useEffect(() => {
    const { width, height } = canvas.current;
    const ctx = canvas.current.getContext("2d");
    let raf;
    let lastFrame, lastFraming;
    const paint = () => {
      const live = performance.now() - engine.liveAt <= 500 ? engine.livePeople : null;
      const incoming = engine.kinectOutputFraming;
      if (live !== lastFrame || incoming !== lastFraming) {
        lastFrame = live;
        lastFraming = incoming;
        const people = live?.map(person => ({
          ...person,
          joints: person.joints.map(({ p3, vis }) => p3 ? [p3.x, p3.y, p3.z, vis] : null),
        })) ?? [];
        const framing = { ...(incoming ?? DEFAULT_OUTPUT), labels: false, grid: false };
        const now = Date.now();
        renderPoses(ctx, width, height, { t: now, people }, framing, now, true);
      }
      raf = requestAnimationFrame(paint);
    };
    paint();
    return () => cancelAnimationFrame(raf);
  }, [engine]);
  return <canvas ref={canvas} className="kinect-skeleton-overlay" width={WALL_OUTPUT_WIDTH} height={WALL_OUTPUT_HEIGHT} aria-hidden="true" />;
}
