// Pure viewport, display, collision, repair, axis, and surface-field domain types.
import type { MeshHandle } from "fast-mesh-wasm";

export type CameraProjection = "perspective" | "orthographic";

/** An orbit arrow: the way the camera moves around the target, as seen on screen. */
export type OrbitDirection = "up" | "down" | "left" | "right";

/** A roll arrow: the way the picture turns on screen. */
export type RollDirection = "cw" | "ccw";

/** The collision panel's mode: two picked meshes, or a contact group of several. */
export type CollisionMode = "pair" | "group";

/** The collision heatmap's slider values, in mesh units (persisted: last-used). */
export interface HeatmapParams {
  depth: number;
  gap: number;
  tolerance: number;
}

/** One repair-issue kind drawn in 3D. */
export type RepairOverlayKind = "holes" | "nonManifold" | "degenerate" | "components";

export const REPAIR_OVERLAY_KINDS: readonly RepairOverlayKind[] = [
  "holes",
  "nonManifold",
  "degenerate",
  "components",
];

/** Diagnostic shading modes across the viewport (#232). */
export type DiagnosticShadingMode =
  | "smooth"
  | "flat"
  | "autoCrease"
  | "wireframeShaded"
  | "matcap"
  | "backfaceWarning";

/** The axis that points up: the floor is the plane where that coordinate is 0. */
export type UpAxis = "z" | "y";

/** Slice axis for CT multiplanar reconstruction (MPR). */
export type SliceAxis = "axial" | "coronal" | "sagittal";

export type SurfaceFieldMode = "none" | "distance" | "thickness" | "meanCurvature" | "gaussianCurvature";

export type SurfaceColormap = "turbo" | "viridis" | "coolwarm" | "grayscale";

export interface SurfaceFieldState {
  mode: SurfaceFieldMode;
  mesh: MeshHandle | null;
  target: MeshHandle | null;
  map: SurfaceColormap;
  min: number;
  max: number;
  maxDistance: number;
}

/** Values from `lo` to `hi` (both inclusive) that an overlay draws in one colour instead of its colormap (#251). */
export interface OverlayBand {
  lo: number;
  hi: number;
  /** RGB, each 0..1. */
  color: readonly [number, number, number];
}

export interface SurfaceFieldOverlayData {
  mesh: MeshHandle;
  values: Float32Array;
  map: SurfaceColormap;
  min: number;
  max: number;
  /** A band of values drawn in one colour: a tolerance band, faces that need no support (#251). */
  band?: OverlayBand | null;
}
