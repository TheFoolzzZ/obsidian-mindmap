/**
 * Camera helpers for pan/zoom (design spec §10.1).
 *
 * Zoom updates must stay compositor-cheap: one factor per input sample,
 * no inherited custom properties, and scroll/translate keep the pointer
 * anchored so the gesture tracks the hand.
 */

/** Convert a wheel/pinch pixel delta into a multiplicative zoom factor. */
export function wheelZoomFactor(deltaY: number): number {
  const delta = Math.max(-80, Math.min(80, deltaY));
  return Math.exp(-delta * 0.003);
}

/**
 * Keep the content point currently under `pointer` (viewport-local px)
 * in the same place after the scrollable size scales by `ratio`.
 */
export function anchoredScroll(scroll: number, pointer: number, ratio: number): number {
  return (scroll + pointer) * ratio - pointer;
}
