import { Box3, Vector3 } from "three";
import { depthScale, interactionDistance } from "./scene-space.js";

// Keep the product silhouette two screen-height percentage points above the bottom quarter.
export const PRODUCT_FLOOR_FRACTION = 0.27;

export class ProductFloor {
  bounds = new Box3();
  corner = new Vector3();

  constructor(topFraction = 0) {
    this.topFraction = topFraction;
  }

  apply(product, wallHeight, orbitCamera) {
    const { min, max } = this.bounds.setFromObject(product);
    if (this.bounds.isEmpty()) return;
    const floor = (PRODUCT_FLOOR_FRACTION - 0.5) * wallHeight;
    const ceiling = (0.5 - this.topFraction) * wallHeight;
    let lift = 0;
    let drop = 0;
    for (const x of [min.x, max.x]) {
      for (const z of [min.z, max.z]) {
        const scale = orbitCamera
          ? -this.corner.set(x, min.y, z).applyMatrix4(orbitCamera.matrixWorldInverse).z / interactionDistance
          : depthScale(z);
        lift = Math.max(lift, floor * Math.max(0, scale) - min.y);
      if (this.topFraction > 0) {
        const topScale = orbitCamera
          ? -this.corner.set(x, max.y, z).applyMatrix4(orbitCamera.matrixWorldInverse).z / interactionDistance
          : scale;
        drop = Math.min(drop, ceiling * Math.max(0, topScale) - max.y);
      }
      }
    }
    product.position.y += drop < 0 ? drop : lift;
    product.updateMatrixWorld(true);
  }
}
