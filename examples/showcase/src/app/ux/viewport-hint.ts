// The one-line hint over the viewport: what the pointer does now. An armed
// tool speaks first (sculpt, mask paint, a Wave 6 tool, the brush centre
// pick), else selecting or moving, in touch words on a coarse pointer.
import type { ActiveToolId, AppSnapshot } from "../state/app-state";

/** A finger is the main pointer here: the hints speak of tapping and pinching. */
export const coarsePointer = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

type Wave6 = AppSnapshot["wave6"];

export interface HintState {
  sculpting: boolean;
  maskPaint: boolean;
  selectTool: Wave6["select"]["activeTool"];
  deformTool: Wave6["deform"]["activeTool"];
  printTool: Wave6["printPrep"]["activeTool"];
  /** Waiting for a click to set the brush centre. */
  picking: boolean;
  /** A placement helper waits for clicks on the selected mesh (#256). */
  placementPick?: boolean;
  /** The align panel picks landmark pairs on its moving and fixed meshes (#253). */
  landmarkPick?: boolean;
  /** The inspect panel takes clicks on the selected mesh as geodesic sources or path points (#252). */
  surfacePick?: "sources" | "path" | null;
  /** 2-Point Segment & Cut active state (#294). */
  segmentCut?: {
    armed: boolean;
    mode: "line" | "seeds";
    pointCount: number;
  } | null;
  /** Currently open single-tool drawer in the Mesh Editor (#301). */
  activeTool?: ActiveToolId | null;
  selected: boolean;
  coarse: boolean;
}

const TOOL_HINTS: Partial<Record<ActiveToolId, string>> = {
  planeCut: "Drag the blue 3D plane handle along its normal · adjust offset · click Cut Mesh",
  repair: "Click health badges to highlight defects in 3D · 1-click Auto Heal Mesh · Ctrl+Z to undo",
  faceSelect: "Pick a selection card (Brush / Box / Lasso / Shell / By Angle) · drag on mesh",
  boolean: "Choose Target A & Source B · pick Union / Difference / Intersection · click Run Boolean",
  hollow: "Pick wall thickness preset · click Hollow Mesh · Ctrl+Z to undo",
  simplify: "Pick 25% / 50% / 75% preset · click Simplify · Ctrl+Z to undo",
  remesh: "Pick Coarse / Medium / Fine density · click Remesh (Isotropic)",
  align: "Pick Moving & Fixed meshes · click Auto ICP Align or pick Landmark Pairs",
  collision: "Pick a Pair or Group to inspect live distance clearance & overlap heatmaps",
  inspect: "Click points on the mesh to measure distance, angle or surface value",
  inspectMaps: "Choose Deviation, Overhang or Quality to paint a calibrated 3D color map",
  transform: "Use Quick Action cards (Center, Lay Flat, Drop to Floor, Mirror) or drag gizmo (T/R/S)",
  deform: "Pick FFD / ARAP / Kelvinlets / XPBD · drag viewport handles · Esc disarms",
};

export function viewportHint(s: HintState): string {
  if (s.segmentCut?.armed) {
    if (s.segmentCut.mode === "line") {
      if (s.segmentCut.pointCount === 0) {
        return "2-Point Cut: click Point A on or beside the mesh · drag to orbit · Esc pauses";
      }
      if (s.segmentCut.pointCount === 1) {
        return "2-Point Cut: click Point B to preview slicing plane · drag to orbit · Esc pauses";
      }
      return "2-Point Cut ready: click Split into 2 Meshes, Keep A, or Keep B · click again to redraw";
    }
    if (s.segmentCut.pointCount < 2) {
      return `Smart Segment: click ${2 - s.segmentCut.pointCount} more seed point${2 - s.segmentCut.pointCount === 1 ? "" : "s"} on the mesh surface · Esc pauses`;
    }
    return `Smart Segment (${s.segmentCut.pointCount} seeds): click mesh to add more seeds or click Split into Segments · Esc pauses`;
  }
  if (s.sculpting) {
    return "Hover any visible mesh to see brush · drag to sculpt · Esc disarms";
  }
  if (s.maskPaint) {
    return "Hover any visible mesh · drag to paint mask · Esc disarms";
  }
  if (s.selectTool !== null) {
    return `Use ${s.selectTool} selection on mesh · Esc disarms`;
  }
  if (s.deformTool !== null) {
    return "Drag deformation handle in viewport · Esc disarms";
  }
  if (s.printTool === "drainHole") {
    return "Click mesh surface to punch drain hole · Esc disarms";
  }
  if (s.printTool === "placeStamp") {
    return "Click mesh surface to align and place stamp · Esc disarms";
  }
  if (s.picking) {
    return "Click the mesh to set the brush center · Esc cancels";
  }
  if (s.placementPick === true) {
    return "Click the selected mesh to pick (the Transform panel says what) · Esc cancels";
  }
  if (s.landmarkPick === true) {
    return "Click a point on the moving mesh, then its match on the fixed mesh · Esc stops";
  }
  if (s.surfacePick === "sources") {
    return "Click the selected mesh to add a distance source · drag to rotate · Esc stops";
  }
  if (s.surfacePick === "path") {
    return "Click points on the selected mesh to draw a path · click the first point to close it · Esc stops";
  }
  if (s.activeTool && TOOL_HINTS[s.activeTool]) {
    return TOOL_HINTS[s.activeTool]!;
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
