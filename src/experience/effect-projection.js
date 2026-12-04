import { MIN_VIS, projector } from "../kinect/render-poses.js";
import { projectJoint, proximity } from "./body.js";
import { WALL_OUTPUT_HEIGHT, WALL_OUTPUT_WIDTH } from "./wall-output.js";

export function effectProjection(wall, framing, minVisibility) {
  if (!framing) {
    return {
      minVisibility,
      project(point) {
        const { x, y, distance } = projectJoint(point, wall);
        return { x, y, influence: proximity(distance, wall) };
      },
    };
  }
  const projectOutput = projector(WALL_OUTPUT_WIDTH, WALL_OUTPUT_HEIGHT, framing);
  return {
    minVisibility: MIN_VIS,
    project({ x, y, z }) {
      const [px, py] = projectOutput([x, y, z]);
      return {
        x: (px / WALL_OUTPUT_WIDTH - 0.5) * wall.width,
        y: (0.5 - py / WALL_OUTPUT_HEIGHT) * wall.height,
        // The framed Kinect feed has no calibrated wall plane for depth falloff.
        influence: 1,
      };
    },
  };
}
