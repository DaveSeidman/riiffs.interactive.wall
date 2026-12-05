import { folder, useControls } from 'leva';
import { CAMERA_FAR, CAMERA_NEAR, verticalFov } from './scene-space.js';

const number = (label, value, min, max, step, hint) => ({
  label, value, min, max, step, hint,
  pad: Math.max(0, Math.ceil(-Math.log10(step))),
});
const toggle = (label, value, hint) => ({ label, value, hint });
const choice = (label, value, options) => ({ label, value, options });
const assetToggle = ['Asset', 'On', 'Off'];

export const subjectBackground = {
  Pulse: 'pulse', Blush: 'blush', Leaf: 'blush', Berry: 'blush',
  Astronaut: 'pulse', Planet1: 'pulse', Planet2: 'pulse', Moon: 'pulse',
};

const groups = {
  Scene: {
    subject: choice('Subject', 'Blush', Object.keys(subjectBackground)),
    motion: choice('Motion', 'Floating', ['Floating', 'Still']),
    particles: toggle('Blush dust', false),
  },
  'Shadow test': {
    shadows: toggle('Shadow maps', false, 'Adds a test shadow light. The wall has shadow maps off.'),
    shadowBias: number('Bias', 0, -.01, .01, .00001, 'Shifts the depth comparison. Try small negative values for self-shadow speckles.'),
    normalBias: number('Normal bias', 0, 0, .12, .0005, 'Offsets the shadow receiver along its surface normal.'),
    shadowIntensity: number('Opacity', 1, 0, 1, .01),
    shadowRadius: number('Softness', 1, 0, 5, .1),
    shadowSize: choice('Resolution', 1024, [512, 1024, 2048]),
    glassShadow: toggle('Glass casts', false, 'Treats glass as opaque in the diagnostic shadow map.'),
  },
  'Bottle pose': {
    pitch: number('Pitch', 12, -180, 180, 1),
    yaw: number('Yaw', -15, -180, 180, 1),
    roll: number('Roll', -4, -180, 180, 1),
    scale: number('Size', 1, .3, 1.9, .01),
    floatAmount: number('Float amount', 1, 0, 3, .01),
    floatSpeed: number('Float speed', 1, .05, 3, .01),
  },
  Camera: {
    fov: number('Vertical FOV', verticalFov(2.25), 10, 45, .05),
    near: number('Near plane', CAMERA_NEAR, .01, 5, .01),
    far: number('Far plane', CAMERA_FAR, 12, 200, 1),
  },
  'Outer glass': {
    transmission: number('Transmission ×', 1, 0, 1, .01),
    glassRoughness: number('Roughness offset', 0, -.10, .60, .005),
    thickness: number('Thickness offset', 0, -.9, 1.4, .005),
    ior: number('IOR offset', 0, -.18, .45, .005),
    dispersion: number('Chromatic aberration', 0, -.15, .40, .001, 'Offsets the glass’s built-in color fringing. Drag left to remove it.'),
    aberrationDistance: number('Aberration distance ×', 1, 0, 8, .05, 'Scales how far the red and blue samples move away from green. Requires chromatic aberration.'),
    glassNormal: number('Normal strength ×', 1, 0, 4, .02),
    glassReflection: number('Reflections ×', 1, 0, 3, .02),
    glassSpecular: number('Specular ×', 1, 0, 2, .02),
    glassCoat: number('Clearcoat offset', 0, -.2, .8, .01),
    softenJoin: toggle('Soften mating faces', true, 'Toggles the wall shader that reduces refractive highlights at the seam.'),
    glassSide: choice('Faces', 'Asset', ['Asset', 'Front', 'Back', 'Both']),
    glassDepth: choice('Depth write', 'Asset', assetToggle),
    polygonOffset: toggle('Polygon offset', false),
    offsetTarget: choice('Offset target', 'Cap', ['Cap', 'Body', 'Both']),
    polygonFactor: number('Offset factor', 0, -5, 5, .05),
    polygonUnits: number('Offset units', 0, -20, 20, .1),
  },
  Interior: {
    liquidRoughness: number('Roughness offset', 0, -.3, .65, .005),
    liquidReflection: number('Reflections ×', 1, 0, 3, .02),
    liquidTint: { label: 'Tint', value: '#ffffff' },
    shimmer: toggle('Shimmer mesh', true),
    labels: toggle('Labels', true),
  },
  Lighting: {
    environment: choice('Environment', 'Asset', ['Asset', 'Room', 'Studio', 'Off']),
    environmentStrength: number('Environment ×', 1, 0, 3, .02),
    exposure: number('Exposure', 1, .25, 2.5, .01),
    keyColor: { label: 'Key color', value: '#d5dfff' },
    keyIntensity: number('Key intensity', 2, 0, 6, .05),
    keyAzimuth: number('Key azimuth', -69, -180, 180, 1),
    keyElevation: number('Key elevation', 35, 0, 88, 1),
    fill: number('Fill ×', 1, 0, 3, .02),
    bloom: number('Bloom ×', 1, 0, 3, .02),
  },
};

export const bottleLabDefaults = Object.fromEntries(
  Object.values(groups).flatMap(group => Object.entries(group).map(([key, input]) => [key, input.value])),
);

export function useBottleLabControls(store) {
  return useControls(
    () => Object.fromEntries(Object.entries(groups).map(([name, controls], index) => [
      name, folder(controls, { collapsed: index > 1 }),
    ])),
    { store },
  );
}
