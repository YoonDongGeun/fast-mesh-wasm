// What the selects of the collision rule offer.
import type {
  BooleanMethod,
  CollisionDistanceBackend,
  CollisionMode,
  CollisionRole,
  CutTrigger,
  MaterialMemory,
  SoftDeformSolver,
} from "fast-mesh-wasm";

export const MODE_OPTIONS: ReadonlyArray<{ value: CollisionMode; label: string }> = [
  { value: "passThrough", label: "passThrough (Overlap)" },
  { value: "rigid", label: "rigid (Block / Slide)" },
  { value: "cut", label: "cut (Boolean)" },
  { value: "softDeform", label: "softDeform (Soft Deform)" },
];

export const ROLE_OPTIONS: ReadonlyArray<{ value: CollisionRole; label: string }> = [
  { value: "symmetric", label: "Symmetric" },
  { value: "movingIsCutter", label: "Moving Is Cutter" },
  { value: "movingIsTarget", label: "Moving Is Target" },
];

export const DISTANCE_BACKEND_OPTIONS: ReadonlyArray<{ value: CollisionDistanceBackend; label: string }> = [
  { value: "bvhSdf", label: "BVH SDF" },
  { value: "fhEdt", label: "FH-EDT" },
];

export const CUT_BACKEND_OPTIONS: ReadonlyArray<{ value: BooleanMethod; label: string }> = [
  { value: "manifold", label: "Manifold" },
  { value: "bvhSdf", label: "BVH SDF" },
  { value: "fhEdt", label: "FH-EDT" },
];

export const CUT_TRIGGER_OPTIONS: ReadonlyArray<{ value: CutTrigger; label: string }> = [
  { value: "onRelease", label: "On Release" },
  { value: "liveStep", label: "Live Step" },
];

export const SOFT_SOLVER_OPTIONS: ReadonlyArray<{ value: SoftDeformSolver; label: string }> = [
  { value: "sdfLaplacian", label: "SDF Laplacian" },
  { value: "kelvinlet", label: "Kelvinlet" },
  { value: "xpbd", label: "XPBD" },
];

export const MEMORY_OPTIONS: ReadonlyArray<{ value: MaterialMemory; label: string }> = [
  { value: "elastic", label: "Elastic (Rollback)" },
  { value: "plastic", label: "Plastic (Retain)" },
];
