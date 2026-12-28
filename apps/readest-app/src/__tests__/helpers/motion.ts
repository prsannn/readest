/** Jumps every running animation to its end, for tests that measure where things settle. */
export const settleMotion = () => {
  for (const animation of document.getAnimations()) {
    if (animation.effect?.getComputedTiming().endTime !== Infinity) animation.finish();
  }
};
