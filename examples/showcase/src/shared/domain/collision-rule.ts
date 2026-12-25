// The engine's collision rule as it is before anyone changes it, so that the
// page need not load the engine to say what it is.
import type { CollisionRule } from "fast-mesh-wasm";

export const DEFAULT_COLLISION_RULE: Readonly<CollisionRule> = {
  mode: "passThrough",
  role: "symmetric",
  distanceBackend: "bvhSdf",
  cutMethod: "manifold",
  cutTrigger: "onRelease",
  softSolver: "sdfLaplacian",
  materialMemory: "elastic",
  compliance: Math.fround(0.05),
  stiffness: 0.5,
  recoveryRate: 1,
  contactMargin: 0,
  selfCollisionGuard: true,
  rigidSlide: true,
};
