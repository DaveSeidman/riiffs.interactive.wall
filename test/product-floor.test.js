import assert from "node:assert/strict";
import test from "node:test";
import { BoxGeometry, Group, Mesh, PerspectiveCamera, Vector3 } from "three";
import { ProductFloor } from "../src/experience/product-floor.js";
import { CAMERA_Z, verticalFov } from "../src/experience/scene-space.js";
import { WALL_OUTPUT_HEIGHT, WALL_TOP_SAFE_FRACTION } from "../src/experience/wall-output.js";

test("the whole rotating bottle clears the bottom quarter by two percentage points", () => {
  const wallHeight = 2.25;
  const product = new Group();
  product.add(new Mesh(new BoxGeometry(.5, .9, .45)));
  product.rotation.set(.2, .5, -.26);
  const floor = new ProductFloor();
  const camera = new PerspectiveCamera(verticalFov(wallHeight), 32 / 9, .1, 100);
  for (const angle of [0, .7, Math.PI]) {
    camera.position.set(CAMERA_Z * Math.sin(angle), 0, CAMERA_Z * Math.cos(angle));
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    product.position.set(-1.4, -.8, 3);
    floor.apply(product, wallHeight, angle ? camera : undefined);
    for (const x of [-.25, .25]) for (const y of [-.45, .45]) for (const z of [-.225, .225]) {
      const projected = new Vector3(x, y, z).applyMatrix4(product.matrixWorld).project(camera);
      assert.ok((projected.y + 1) / 2 >= .27 - 1e-6);
    }
    product.position.y = .8;
    floor.apply(product, wallHeight, angle ? camera : undefined);
    assert.equal(product.position.y, .8);
  }
});

test("tilted large bottles clear the top 80 pixels and retain their bottom clearance", () => {
  const wallHeight = 2.25;
  const product = new Group();
  product.add(new Mesh(new BoxGeometry(.5, .9, .45)));
  const safeArea = new ProductFloor(WALL_TOP_SAFE_FRACTION);
  const camera = new PerspectiveCamera(verticalFov(wallHeight), 32 / 9, .1, 100);
  camera.position.z = CAMERA_Z;
  camera.updateMatrixWorld();
  for (const z of [3, 5.6]) {
    for (const y of [-.6, .65]) {
      product.position.set(-1.4, y, z);
      product.scale.setScalar(z === 3 ? .875 : .63);
      product.rotation.set(.37, .61, -.32);
      safeArea.apply(product, wallHeight);
      for (const x of [-.25, .25]) for (const y of [-.45, .45]) for (const z of [-.225, .225]) {
        const projected = new Vector3(x, y, z).applyMatrix4(product.matrixWorld).project(camera);
        assert.ok((1 - projected.y) / 2 * WALL_OUTPUT_HEIGHT >= 80 - 1e-6);
        assert.ok((projected.y + 1) / 2 >= .27 - 1e-6);
      }
    }
  }
});
