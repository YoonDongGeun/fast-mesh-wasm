// The one-line hint over the viewport: what the pointer does now. A tool that
// is on speaks first, else selecting or moving, in touch words on a coarse
// pointer.

/** A finger is the main pointer here: the hints speak of tapping and pinching. */
export const coarsePointer = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

export interface HintState {
  /** What the open tool says (`useToolHint`). */
  tool?: string | null;
  selected: boolean;
  coarse: boolean;
}

export function viewportHint(s: HintState): string {
  if (typeof s.tool === "string") {
    return s.tool;
  }
  if (!s.selected) {
    return s.coarse
      ? "Tap a mesh to select it · drag to rotate · pinch to zoom · two fingers to pan"
      : "Click a mesh to select it · drag to rotate · scroll to zoom · Ctrl+K search · drop files to load";
  }
  return s.coarse
    ? "Drag the gizmo to move · tap empty space to deselect"
    : "Drag the gizmo to move · T/R/S move/rotate/scale · F focus · Ctrl+K search · Esc deselect";
}
