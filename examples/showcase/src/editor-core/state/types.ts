// Headless state types and slice contracts for Showcase's editor stores.
// Zero React, Three.js, or DOM imports: renderer resources (like THREE.Material) live
// in `viewport/ux/mesh-material-cache.ts` keyed by `MeshHandle`.
import type {
  AdjacencyKind,
  Analysis,
  ArapWeights,
  BooleanMethod,
  CollisionDistanceBackend,
  CollisionMode as Wave6CollisionMode,
  CollisionRole,
  ContourSlice,
  CutTrigger,
  FfdBasis,
  FfdLatticeData,
  FittedPrimitiveReport,
  KelvinletScale,
  MaterialMemory,
  MeshHandle,
  PackedPointCloud,
  SectionHandle,
  SectionPlane,
  SoftDeformSolver,
} from "fast-mesh-wasm";
import type { Vec3 } from "../../shared/domain/vec3";
import {
  type CameraProjection,
  type CollisionMode,
  type DiagnosticShadingMode,
  type HeatmapParams,
  type OrbitDirection,
  type OverlayBand,
  REPAIR_OVERLAY_KINDS,
  type RepairOverlayKind,
  type RollDirection,
  type SliceAxis,
  type SurfaceColormap,
  type SurfaceFieldMode,
  type SurfaceFieldOverlayData,
  type SurfaceFieldState,
} from "../../shared/domain/view-types";
import type { ScaleIndicator, ShowcaseTheme } from "../../shared/ux/settings";
import type { ImportScale, LengthUnit } from "../../shared/ux/units";

export {
  REPAIR_OVERLAY_KINDS,
  type CameraProjection,
  type CollisionMode,
  type DiagnosticShadingMode,
  type HeatmapParams,
  type OverlayBand,
  type RepairOverlayKind,
  type SurfaceColormap,
  type SurfaceFieldMode,
  type SurfaceFieldOverlayData,
  type SurfaceFieldState,
};

export type GizmoMode = "translate" | "rotate" | "scale";

/** A request to point the camera at a mesh (or bounding box); `n` distinguishes repeated requests. */
export interface FocusRequest {
  /** `null` with a `box` that is no mesh's. */
  mesh: MeshHandle | null;
  n: number;
  /** Look from this direction (default: the camera's current one). */
  dir?: readonly [number, number, number];
  /** Frame this world box instead of the mesh (the boot landing frames the volume). */
  box?: { center: readonly [number, number, number]; radius: number };
}

export interface Item {
  /** A React key. */
  id: number;
  mesh: MeshHandle;
  name: string;
  /** The mesh's colour (`0xrrggbb`), for its swatch and viewport material base colour. */
  color: number;
  /** The triangle count when loaded (repairs change it; see `useTriangleCount`). */
  triangles: number;
  /**
   * The mesh origin: its bounding box centre when loaded. `scene.matrix4`
   * has it in: see `worldCenter` (shared/ux/mesh-center.ts) for the mesh's
   * middle in the world.
   */
  center: Vec3;
  /** Half the bounding box diagonal, for focusing the camera. */
  radius: number;
  /** The retained source volume's id (DICOM + phantoms), for the volume view. */
  volumeId: string | null;
  /** The suggested volume preset (a sample's descriptor hint), if any. */
  preset: string | null;
  /** How its numbers became millimetres on load: already applied, provenance only. */
  importScale: ImportScale;
  /** Whether object transforms, sculpting, and masking are locked on this mesh (#235). */
  locked: boolean;
  /** Per-mesh diagnostic shading override, or `null` to follow scene shading (#235). */
  shadingOverride: DiagnosticShadingMode | null;
}

export type JobPhase = "reading" | "parsing" | "decimating" | "adding" | "done" | "error";

/** One file (or the demo set) being loaded. */
export interface Job {
  id: number;
  name: string;
  phase: JobPhase;
  message?: string;
  /** Load progress, 0..1, while reading/parsing/decimating/adding (unset: indeterminate). */
  progress?: number;
  /** Post-load summary (triangles, time, decimation) shown on done jobs. */
  summary?: string;
}

/** The meshes the collision panel colours, each against the other; `null` for none picked. */
export interface CollisionPair {
  a: MeshHandle | null;
  b: MeshHandle | null;
}

/** The collision panel's contact group: the ticked meshes and which of them are measured to each other. */
export interface GroupSetup {
  members: readonly MeshHandle[];
  /** Every pair of members, or the listed ones (either way round). */
  pairs: readonly (readonly [MeshHandle, MeshHandle])[] | "all";
}

/**
 * The linked volume-view state: slice positions, window preset, scene
 * overlay, 3D preset, shown tab. The panel and the viewport overlay
 * steer the same state.
 */
export interface VolumeMpr {
  volumeId: string;
  slices: Record<SliceAxis, number>;
  window: number;
  inScene: boolean;
  preset: number;
  tab: "volume" | "slices";
  customWindow?: number | null;
  customLevel?: number | null;
  isoThreshold?: number | null;
  showIsoPreview?: boolean;
  layout?: "quad" | "3d" | "slices";
}

/** Persistent on-canvas colorbar metadata for Inspect Color Maps (#299). */
export interface ActiveColorbarLegend {
  title: string;
  unit: string;
  gradient: string;
  ticks: readonly string[];
  band?: { color: string; label: string } | null;
}

export interface HistoryStackStep {
  readonly id: number;
  readonly label: string;
  readonly detail?: string;
  readonly at: number;
}

export interface HistoryStackState {
  readonly steps: readonly HistoryStackStep[];
  readonly cursor: number;
}

/** The repair panel's latest analysis, shared with the 3D overlay. */
export interface RepairAnalysis {
  mesh: MeshHandle;
  analysis: Analysis;
}

/** One inspection tool of the inspect panel: ruler, click-to-query, section plane, clip box or angle (#257). */
export type InspectTool = "ruler" | "query" | "section" | "clip" | "angle";

/** The inspect section plane: the store's handle and its plane, for the panel and the gizmo. */
export interface InspectSection {
  handle: SectionHandle;
  plane: SectionPlane;
}

/** A click-to-query hit: the mesh, the snapped vertex slot, and its world point. */
export interface InspectQuery {
  mesh: MeshHandle;
  slot: number;
  point: Vec3;
}

export type CameraPreset = "front" | "back" | "left" | "right" | "top" | "bottom";

export interface CameraPresetRequest {
  preset: CameraPreset;
  n: number;
}

export interface CameraDirectionRequest {
  dir: readonly [number, number, number];
  up: readonly [number, number, number];
  n: number;
}

/** A navigation cube arrow (#255): an orbit about the screen's axes, or a roll about the view direction. */
export type CameraStep =
  | { kind: "orbit"; direction: OrbitDirection; deg: number }
  | { kind: "roll"; direction: RollDirection; deg: number };

/** The latest arrow step; `n` makes a repeated press new. */
export type CameraStepRequest = CameraStep & { n: number };

/** A workspace ribbon tab (#228). */
export type WorkbenchTab =
  | "home"
  | "select"
  | "repair"
  | "edit"
  | "sculpt"
  | "align"
  | "volume"
  | "inspect"
  | "print";

/** Extended Mesh Healer defect overlay toggles (#235). */
export type HealerOverlayKind = "selfIntersections" | "inverted" | "slivers";

/** Focus request targeting a defect region or object from the Mesh Healer (#235). */
export interface FocusTargetRequest {
  mesh: MeshHandle;
  center: Vec3;
  radius: number;
  n: number;
}

export interface Wave6SelectState {
  activeTool: null | "lasso" | "box" | "brush" | "crease" | "shell";
  combineMode: "replace" | "add" | "subtract" | "intersect";
  visibleOnly: boolean;
  backfaceCull: boolean;
  brushRadius: number;
  creaseAngleDeg: number;
  islandMaxFaces: number;
  adjacency: AdjacencyKind;
}

export interface Wave6DeformState {
  algorithm: "ffd" | "arap" | "kelvinlet" | "xpbd";
  activeTool: null | "ffdCage" | "arapPin" | "arapHandle" | "kelvinletDrag" | "xpbdPin";
  ffdDims: [number, number, number];
  ffdBasis: FfdBasis;
  ffdLattice: FfdLatticeData | null;
  arapAnchors: number[];
  arapHandles: Array<{ vertex: number; target: [number, number, number] }>;
  arapWeights: ArapWeights;
  kelvinletKind: "grab" | "scale" | "twist" | "pinch";
  kelvinletScale: KelvinletScale;
  kelvinletNu: number;
  kelvinletEpsilon: number;
  kelvinletSymX: boolean;
  kelvinletSymY: boolean;
  kelvinletSymZ: boolean;
  xpbdSelfCollision: boolean;
  xpbdThickness: number;
  xpbdStretchCompliance: number;
  xpbdBendCompliance: number;
  xpbdSubsteps: number;
  xpbdProtectMask: boolean;
  lastReport: string | null;
}

export interface Wave6CollisionState {
  mode: Wave6CollisionMode;
  role: CollisionRole;
  distanceBackend: CollisionDistanceBackend;
  cutBackend: BooleanMethod;
  cutTrigger: CutTrigger;
  softSolver: SoftDeformSolver;
  materialMemory: MaterialMemory;
  rigidSlide: boolean;
  compliance: number;
  recoveryRate: number;
  preventSelfIntersection: boolean;
  lastStepSummary: string | null;
}

export interface Wave6MetrologyState {
  fittedPrimitive: FittedPrimitiveReport | null;
  showPrimitiveOverlay: boolean;
  contourSlices: ContourSlice[] | null;
  showContoursOverlay: boolean;
  pointCloud: PackedPointCloud | null;
  showPointCloudOverlay: boolean;
  pointCloudReport: string | null;
}

export interface Wave6State {
  select: Wave6SelectState;
  deform: Wave6DeformState;
  collision: Wave6CollisionState;
  metrology: Wave6MetrologyState;
}

export function createDefaultWave6State(): Wave6State {
  return {
    select: {
      activeTool: null,
      combineMode: "replace",
      visibleOnly: true,
      backfaceCull: true,
      brushRadius: 0.25,
      creaseAngleDeg: 35,
      islandMaxFaces: 24,
      adjacency: "edge",
    },
    deform: {
      algorithm: "ffd",
      activeTool: null,
      ffdDims: [3, 3, 3],
      ffdBasis: "bernstein",
      ffdLattice: null,
      arapAnchors: [],
      arapHandles: [],
      arapWeights: "cotangent",
      kelvinletKind: "grab",
      kelvinletScale: "bi",
      kelvinletNu: 0.35,
      kelvinletEpsilon: 0.4,
      kelvinletSymX: false,
      kelvinletSymY: false,
      kelvinletSymZ: false,
      xpbdSelfCollision: true,
      xpbdThickness: 0.02,
      xpbdStretchCompliance: 0.0,
      xpbdBendCompliance: 0.02,
      xpbdSubsteps: 4,
      xpbdProtectMask: true,
      lastReport: null,
    },
    collision: {
      mode: "passThrough",
      role: "symmetric",
      distanceBackend: "bvhSdf",
      cutBackend: "manifold",
      cutTrigger: "onRelease",
      softSolver: "sdfLaplacian",
      materialMemory: "elastic",
      rigidSlide: true,
      compliance: Math.fround(0.05),
      recoveryRate: 1.0,
      preventSelfIntersection: true,
      lastStepSummary: null,
    },
    metrology: {
      fittedPrimitive: null,
      showPrimitiveOverlay: false,
      contourSlices: null,
      showContoursOverlay: false,
      pointCloud: null,
      showPointCloudOverlay: false,
      pointCloudReport: null,
    },
  };
}

export const DEFAULT_WAVE6_STATE: Wave6State = createDefaultWave6State();

/** Viewport and display preferences, camera requests, and units and import settings. */
export interface ViewPrefsSlice {
  /** The app theme (a display setting: persisted, not undoable). */
  theme: ShowcaseTheme;
  /** Whether the sidebars show (a display setting: persisted, not undoable). */
  leftVisible: boolean;
  rightVisible: boolean;
  /** The sidebar widths, in pixels (a display setting: persisted, not undoable). */
  leftWidth: number;
  rightWidth: number;
  /** Draw every mesh wireframed (a display setting: not undoable). */
  wireframe: boolean;
  /** Viewport diagnostic shading mode (#232). */
  shadingMode: DiagnosticShadingMode;
  /** Dihedral crease threshold in degrees for Auto-Crease shading (#232). */
  creaseAngleDeg: number;
  /** Active TransformControls gizmo mode ("translate" | "rotate" | "scale"). */
  gizmoMode: GizmoMode;
  /** Latest camera focus request; `n` distinguishes repeated clicks. */
  focusRequest: FocusRequest | null;
  /** Monotonic tick triggering a viewport reset-view animation. */
  resetViewTick: number;
  /** Viewport camera projection mode (#195; persisted since #255). */
  cameraProjection: CameraProjection;
  /** Latest camera preset request; `n` distinguishes repeated clicks (#195). */
  cameraPresetRequest: CameraPresetRequest | null;
  /** Arbitrary ViewCube edge/corner direction request (#232). */
  cameraDirectionRequest: CameraDirectionRequest | null;
  /** Latest navigation cube arrow step (#255). */
  cameraStepRequest: CameraStepRequest | null;
  /** The viewport's scale indicator (#255; a display setting: persisted, not undoable). */
  scaleIndicator: ScaleIndicator;
  /** Whether the XYZ axis basis shows (#255; a display setting: persisted, not undoable). */
  showAxisBasis: boolean;
  /**
   * The width, in distance units, of the blend at the heatmap's colour
   * boundaries (fragment shading's `edgeSoftness`); 0 is a hard edge.
   */
  edgeSoftness: number;
  /**
   * The collision heatmap's slider values (`null` until a slider moves:
   * the defaults then follow the meshes' scale). Persisted: last-used.
   */
  heatmapParams: HeatmapParams | null;
  /** Fast heatmap mode (bounded fields; persisted: last-used, not undoable). */
  heatmapFast: boolean;
  /** The display unit: the project's (text only, every stored value stays in mm). */
  units: LengthUnit;
  /** The display unit new sessions and older project files start on (persisted). */
  defaultUnits: LengthUnit;
  /** What files loaded from here on are assumed to be in (not persisted: a surprise on the next load). */
  importScale: ImportScale;
  /** Heavy loads are decimated on load (#113, via the #118 simplify op). */
  decimateOnLoad: boolean;
  /** Simplified Mesh Editor mode showing only essential everyday tools in a single compact bar. */
  simpleMode: boolean;
}
