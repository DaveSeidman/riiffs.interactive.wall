export const TRANSITION_DURATION = 2;

export function transitionFrame(elapsed) {
  const phase = Math.min(1, Math.max(0, elapsed / TRANSITION_DURATION));
  return {
    finished: elapsed >= TRANSITION_DURATION,
    phase,
    dissolve: phase * phase * (3 - 2 * phase),
  };
}
