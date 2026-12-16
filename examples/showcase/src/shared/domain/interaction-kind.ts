// Viewport pointer/interaction claim identifiers shared between ToolState
// (claim ownership) and editor-core/interaction-controller (priority table).
export type InteractionKind =
  | "sculpt"
  | "maskPaint"
  | "wave6Select"
  | "wave6Deform"
  | "wave6PrintPrep"
  | "brushPick"
  | "placementPick"
  | "alignLandmarkPick"
  | "surfacePathPick"
  | "segmentCut"
  | "inspect";
