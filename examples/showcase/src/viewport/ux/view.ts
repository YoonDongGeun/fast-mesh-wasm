// Backward-compatible facade over the default `ViewportRuntime` instance.
// New code and multi-viewport hosts should prefer `useViewportRuntime()` or
// `ThreeViewportAdapter.runtime` / `editor.pointer` / `editor.scene`.
import { defaultViewportRuntime, type Hover } from "./viewport-runtime";

export type { Hover };

export const view = defaultViewportRuntime;

/** Sets `view.dragging` and tells listeners when it changes. */
export function setDragging(dragging: boolean): void {
  view.setDragging(dragging);
}

/** Sets `view.hover` and tells listeners when it changes. */
export function setHover(hover: Hover | null): void {
  view.setHover(hover);
}
