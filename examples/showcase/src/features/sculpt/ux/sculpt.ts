// The sculpt stroke: public facade re-exporting brush definitions, remesh/dyntopo
// helpers, geometry/falloff math, grab regions, stroke scheduling, and mask utils.
export {
  dabOp,
  dabOperation,
  DEFAULT_STRENGTHS,
  FILTER_KIND_OPTIONS,
  GRAB_METHOD_OPTIONS,
  INFLATE_METHOD_OPTIONS,
  reflectCenters,
  RELAX_PASSES,
  sculptBrush,
  sculptOpForTool,
  SMOOTH_METHOD_OPTIONS,
  toSurfaceFilter,
  toSymmetry,
  TWIST_METHOD_OPTIONS,
} from "./sculpt-brush";
export type {
  MethodOption,
  SculptBrush,
  SculptBrushExtras,
  SculptOpName,
  SculptTool,
} from "./sculpt-brush";
export { GrabRegion } from "./sculpt-grab";
export {
  checkMask,
  invertMaskIds,
  MaskError,
  maskUsable,
  paintMaskIds,
  unionMaskIds,
} from "./sculpt-mask";
export type { SculptMask } from "./sculpt-mask";
export {
  DAB_SHARE,
  dabSpacing,
  faceNormal,
  falloffWeight,
  farEnough,
  GRAB_MAX_STRETCH,
  grabLocalDelta,
  interpolateHit,
  meanEdgeLength,
  TELEPORT_RADII,
  widestGrabReach,
  worldPerPixel,
} from "./sculpt-math";
export {
  applyDyntopoRoi,
  buildDyntopoOptions,
  DYNTOPO_MODE_OPTIONS,
  dyntopoCursorRatio,
  LIVE_HUGE_MAX_SPLITS,
  LIVE_MAX_SPLITS,
  LIVE_REMESH_MIN_DABS,
  LIVE_REMESH_MIN_MS,
  liveMaxSplits,
  liveRemeshDue,
  REMESH_TRI_LIMIT,
  remeshTooBig,
  strokeRegionSpheres,
  symmetricRemeshOps,
} from "./sculpt-remesh";
export type { RegionSphere } from "./sculpt-remesh";
export { SculptStroke } from "./sculpt-stroke";
export type { StrokeOptions } from "./sculpt-stroke";
