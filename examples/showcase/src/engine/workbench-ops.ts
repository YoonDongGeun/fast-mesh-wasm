// Unified workbench operation bridge (#195):
// Boolean CSG, Destructive Plane Cut, Offset/Shell, Resampling, Rigid ICP Align,
// Duplicate/Mirror, and Surface Field Analysis (Contact Distance, Thickness, Mean/Gaussian Curvature),
// working seamlessly with both synchronous `Scene` and `WorkerScene`.
export {
  duplicateMesh,
  extractLiveMeshData,
  isWorkerScene,
  mirrorMesh,
  type LiveMeshSnapshot,
  type MirrorAxis,
  type MirrorPlane,
} from "./ops/mesh-snapshot";

export {
  runBatchBoolean,
  runBooleanCsg,
  type BatchBooleanRunResult,
  type BooleanOperation,
  type BooleanRunResult,
} from "./ops/boolean-ops";

export {
  buildCutPlane,
  fillLattice,
  generateRelief,
  planLattice,
  planWrap,
  previewLattice,
  runAddRelief,
  runConvexHull,
  runDelaunayFlips,
  runDenoise,
  runExtrudeBase,
  runExtrudeFaces,
  runIsotropicRemesh,
  runOffset,
  runPlaneCut,
  runShell,
  runSimplify,
  runSubdivide,
  runWrap,
  type ConvexHullRunResult,
  type CutAxis,
  type CutKeepSide,
  type OffsetModeAlgorithm,
  type WrapRunResult,
} from "./ops/modeling-ops";

export {
  runDetectSymmetryPlane,
  runIcpAlign,
  runLandmarkAlign,
  runMultistageAlign,
  type MultistageAlignResult,
} from "./ops/align-ops";

export {
  applySurfaceField,
  clearAppliedSurfaceField,
  computeGaussianCurvature,
  evaluateOverlayColor,
  evaluateSurfaceColormap,
  summarizeFieldValues,
  type AppliedSurfaceField,
} from "./ops/surface-field-ops";
