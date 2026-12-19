// Pure alignment domain types shared across `editor-core/`, `features/`, and `app/`.
import type { MeshHandle, Vec3 } from "fast-mesh-wasm";

/** Which mesh of a pair a landmark is on. */
export type LandmarkSide = "moving" | "fixed";

/** The landmark pairs picked so far, each point in its mesh's local render frame. */
export interface LandmarkSet {
  moving: MeshHandle;
  fixed: MeshHandle;
  movingPoints: readonly Vec3[];
  fixedPoints: readonly Vec3[];
  /** Whether canvas clicks add points (Esc stops it and keeps the points). */
  picking: boolean;
}

/** A detected symmetry plane, kept in its mesh's local render frame. */
export interface SymmetryPlaneShown {
  mesh: MeshHandle;
  /** A point on the plane (local). */
  point: Vec3;
  /** The plane's unit normal (local). */
  normal: Vec3;
  /** The RMS distance from the reflected surface to the mesh (mm) when it was detected. */
  errorRms: number;
  /** 1 for an exact mirror image, toward 0 for none. */
  score: number;
}
