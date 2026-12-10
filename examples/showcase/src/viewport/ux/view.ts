// Backward-compatible facade over the default `ViewportRuntime` instance.
// New code and multi-viewport hosts should prefer `useViewportRuntime()` or
// `ThreeViewportAdapter.runtime` / `editor.pointer` / `editor.scene`.
import { defaultViewportRuntime, type Hover } from "./viewport-runtime";

export type { Hover };

export const view = defaultViewportRuntime;

/**
 * Runs a history action unless a stroke's button is down, then it is ignored.
 * Once the button is up it waits for `strokeLanding` to settle.
 */
export function afterStroke(run: () => void): void {
  view.afterStroke(run);
}

/** Sets `view.dragging` and tells listeners when it changes. */
export function setDragging(dragging: boolean): void {
  view.setDragging(dragging);
}

/** Sets `view.hover` and tells listeners when it changes. */
export function setHover(hover: Hover | null): void {
  view.setHover(hover);
}
