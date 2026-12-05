import { bottleLetteringLook } from "./bottle-lettering.js";

export const defaultBottleLook = {
  ...bottleLetteringLook,
  blushTint: [1.12, 1.76, .37],
  glassCornerTightening: .28,
  liquidShoulder: [.62, .91],
};

const state = import.meta.hot?.data.bottleLookState ?? {
  look: defaultBottleLook,
  listeners: new Set(),
};

export const getBottleLook = () => state.look;

export function subscribeBottleLook(listener) {
  state.listeners.add(listener);
  return () => state.listeners.delete(listener);
}

if (import.meta.hot) {
  import.meta.hot.data.bottleLookState = state;
  import.meta.hot.accept(updated => {
    if (!updated) return;
    state.look = updated.defaultBottleLook;
    for (const listener of state.listeners) listener();
  });
}
