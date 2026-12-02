// The app's own state, beside the SceneStore: the meshes it shows (name,
// material, size), the loads in progress, the collision pair and the
// contact group. A tiny
// external store, so the loader (outside React) and the components share it;
// read it with `useApp`.
import type { Analysis, DyntopoMode, MeshHandle, SectionHandle, SectionPlane } from "fast-mesh-wasm";
import type { PermanentStep, SceneStore } from "fast-mesh-wasm/store";
import { useSyncExternalStore } from "react";
import * as THREE from "three";
import type { Vec3 } from "../../io/mesh-data";
import type { LoadedMesh } from "../../io/protocol";
import type { SliceAxis } from "../../features/ct/ux/volume-slice";
import type { SculptBrush, SculptMask } from "../../features/sculpt/ux/sculpt";
import { installDiagnosticShader } from "../../features/view/ui/shading";
import type { OrbitDirection, RollDirection } from "../../features/view/ux/view-steps";
import {
  addMembersToGroup,
  createGroup,
  dropMember,
  type NamedGroup,
  removeGroup,
  renameGroup,
  restoreMember,
  setColored,
  toggleCheck,
} from "../../features/collision/ux/groups";
import {
  clampSidebarWidth,
  DEFAULT_SIDEBAR_WIDTH,
  defaultSettings,
  type ScaleIndicator,
  type SculptFilterSettings,
  type SculptMethods,
  type SculptSymmetrySettings,
  type ShowcaseSettings,
  type ShowcaseTheme,
} from "../../shared/ux/settings";
import { meshOrigin } from "../../shared/ux/mesh-center";
import { type ImportScale, type LengthUnit, NO_IMPORT_SCALE } from "../../shared/ux/units";
import { describePermanent } from "../ux/history-notice";
import { createDefaultWave6State, type Wave6State } from "./wave6-state";
import { DEFAULT_PLACEMENT_TOOL, type PlacementToolState } from "../../features/transform/ux/placement-picks";
import { type AlignToolState, DEFAULT_ALIGN_TOOL } from "../../features/transform/ux/align-state";
import { DEFAULT_OBJECT_INFO, type ObjectInfoState } from "../../features/inspect/ux/object-info-state";
import { DEFAULT_SURFACE_PATH_TOOL, type SurfacePathToolState } from "../../features/inspect/ux/surface-paths";
import { type BuildPlate, DEFAULT_BUILD_PLATE } from "../../features/build-plate/ux/plate";
import type { Polyline, PolylineDisplay } from "../../features/polylines/ux/polyline";
import { PolylineHistory } from "../../features/polylines/ux/polyline-history";

export interface Item {
  /** A React key. */
  id: number;
  mesh: MeshHandle;
  name: string;
  /**
   * Owned by the app (one per mesh, as `bindMesh` requires); disposed on
   * removal (an undone removal shows it again: the renderer sets it up afresh).
   */
  material: THREE.MeshStandardMaterial;
  /** The mesh's colour (`0xrrggbb`), for its swatch: the material turns white while a colouring shows. */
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

/** A listed mesh that undo or redo can bring back, with the places it had. */
interface ParkedItem {
  item: Item;
  /** Its index in the list. */
  at: number;
  /** It was the primary selection. */
  primary: boolean;
  /** The sides of the collision pair it was picked for. */
  sides: readonly (keyof CollisionPair)[];
  /** It was a member of the contact group, with the listed pairs naming it. */
  grouped: boolean;
  pairs: readonly (readonly [MeshHandle, MeshHandle])[];
  /** The named groups it was in. */
  folders: readonly number[];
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

/** The collision panel's mode: two picked meshes, or a contact group of several. */
export type CollisionMode = "pair" | "group";

/** The collision panel's contact group: the ticked meshes and which of them are measured to each other. */
export interface GroupSetup {
  members: readonly MeshHandle[];
  /** Every pair of members, or the listed ones (either way round). */
  pairs: readonly (readonly [MeshHandle, MeshHandle])[] | "all";
}

/** The collision heatmap's slider values, in mesh units (persisted: last-used). */
export interface HeatmapParams {
  depth: number;
  gap: number;
  tolerance: number;
}

/**
 * A brush-center pick in flight: armed for `mesh` while `point` is `null`,
 * landed once the viewport writes the local point. The repair panel consumes
 * it (into its center inputs) and clears it.
 */
export interface BrushPick {
  mesh: MeshHandle;
  point: Vec3 | null;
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

export type ActiveToolId =
  | "transform"
  | "faceSelect"
  | "placement"
  | "repair"
  | "boolean"
  | "batchBoolean"
  | "planeCut"
  | "segmentCut"
  | "offset"
  | "extrude"
  | "convexHull"
  | "simplify"
  | "remesh"
  | "hollow"
  | "lattice"
  | "drain"
  | "stamp"
  | "polylines"
  | "sculpt"
  | "deform"
  | "align"
  | "collision"
  | "points"
  | "inspect"
  | "inspectSection"
  | "inspectMaps"
  | "inspectMetrology"
  | "buildPlate"
  | "export";

export interface PlaneCutPreview {
  mesh: MeshHandle;
  axis: "x" | "y" | "z" | "custom";
  offset: number;
  customNormal: [number, number, number];
}

export interface SegmentCutSeed {
  readonly id: number;
  readonly triIndex: number;
  readonly vertexIndex: number;
  readonly point: Vec3;
  readonly colorHex: number;
  readonly colorCss: string;
  readonly label: string;
}

export interface SegmentCutState {
  /** Whether clicking in the 3D viewport places cut points / segmentation seeds. */
  armed: boolean;
  /** Active sub-mode: 2-point screen-line plane split or 2+ point curvature/geodesic seed segmentation. */
  mode: "line" | "seeds";
  /** Target mesh being segmented/cut. */
  mesh: MeshHandle | null;
  /** Up to 2 world-space points for the 2-point screen-line cut. */
  linePoints: readonly Vec3[];
  /** Camera view direction captured when the 2nd point was placed (`(B - A) x viewDir`). */
  lineViewDir: Vec3 | null;
  /** Whether plane cuts cap open rims. */
  lineCap: boolean;
  /** 2 or more surface seeds for curvature-aware / geodesic segmentation. */
  seeds: readonly SegmentCutSeed[];
  /** Segmentation algorithm: curvature/concavity-weighted watershed or WASM geodesic Voronoi. */
  algorithm: "curvature" | "geodesic";
  /** Concave-crease curvature sensitivity multiplier (0 = pure Euclidean dual-graph, 6 = default smart). */
  curvatureSensitivity: number;
  /** Apply majority-vote boundary smoothing after partitioning. */
  smoothBoundary: boolean;
  /** Keep the original unsplit mesh when splitting into segments. */
  keepOriginal: boolean;
  /** Per-triangle segment label preview (`0..seeds.length-1`, `-1` dead), or null when not computed. */
  previewLabels: Int32Array | null;
  /** Per-seed triangle counts for the live preview. */
  previewCounts: readonly number[];
}

export const DEFAULT_SEGMENT_CUT: SegmentCutState = {
  armed: false,
  mode: "line",
  mesh: null,
  linePoints: [],
  lineViewDir: null,
  lineCap: true,
  seeds: [],
  algorithm: "curvature",
  curvatureSensitivity: 6,
  smoothBoundary: true,
  keepOriginal: false,
  previewLabels: null,
  previewCounts: [],
};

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

/** One repair-issue kind drawn in 3D (see `viewport/repair-overlays`). */
export type RepairOverlayKind = "holes" | "nonManifold" | "degenerate" | "components";

export const REPAIR_OVERLAY_KINDS: readonly RepairOverlayKind[] = [
  "holes",
  "nonManifold",
  "degenerate",
  "components",
];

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

export type CameraProjection = "perspective" | "orthographic";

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
export type WorkbenchTab = "home" | "select" | "repair" | "edit" | "sculpt" | "align" | "volume" | "inspect";

/** Diagnostic shading modes across the viewport (#232). */
export type DiagnosticShadingMode =
  | "smooth"
  | "flat"
  | "autoCrease"
  | "wireframeShaded"
  | "matcap"
  | "backfaceWarning";

/** Extended Mesh Healer defect overlay toggles (#235). */
export type HealerOverlayKind = "selfIntersections" | "inverted" | "slivers";

/** Focus request targeting a defect region or object from the Mesh Healer (#235). */
export interface FocusTargetRequest {
  mesh: MeshHandle;
  center: Vec3;
  radius: number;
  n: number;
}

export interface AppSnapshot {
  items: readonly Item[];
  jobs: readonly Job[];
  collision: CollisionPair;
  collisionMode: CollisionMode;
  group: GroupSetup;
  /** The meshes ticked in the list, in list order: the next named group's members. */
  checks: readonly MeshHandle[];
  /** The named mesh groups. */
  meshGroups: readonly NamedGroup<MeshHandle>[];
  /** The brush-center pick in flight, if any. */
  brushPick: BrushPick | null;
  /** The sculpt brush armed on a mesh, if any: hover shows its ball, press-and-hold paints. */
  sculpt: SculptBrush | null;
  /**
   * The painted protected region on a mesh, if any: deform dabs leave its
   * vertices in place (see `features/sculpt/ux/sculpt.ts`'s mask contract). `null` when never painted or cleared — loudly, with
   * `sculptMaskNotice`, when a topology edit takes a masked vertex.
   */
  sculptMask: SculptMask | null;
  /** Whether the mask's tint shows while a sculpt tool or the mask paint is armed. */
  sculptMaskShown: boolean;
  /** The mask paint is armed: press-and-hold paints the protected region. */
  maskPaint: boolean;
  /** The mask paint radius, in mesh units. */
  maskRadius: number;
  /** Why the mask was last cleared against its will (`null` when it stands or was cleared by hand). */
  sculptMaskNotice: string | null;
  /** A stroke's end also remeshes its whole region (in the same undo step on the sync scene). Off by default: it rewrites what the stroke did not touch. */
  sculptRemesh: boolean;
  /**
   * A stroke splits the triangles it stretches, so no triangle balloons mid-stroke.
   * Same undo step as the stroke (see `liveRemeshDue`'s semantics note in
   * `features/sculpt/ux/sculpt.ts`): the live passes repair inside the stroke's open
   * step and never open one of their own.
   */
  sculptLiveRemesh: boolean;
  /** Whether Dynamic Topology (Dyntopo) runs during sculpt strokes (#212; persisted). */
  sculptDyntopo: boolean;
  /** Dynamic Topology split/collapse mode (#212; persisted). */
  sculptDyntopoMode: DyntopoMode;
  /** Dynamic Topology detail ratio in `(0.01, 2]` (#212; persisted). */
  sculptDyntopoDetail: number;
  /** Per-brush algorithm selections (#177, #192; persisted). */
  sculptMethods: SculptMethods;
  /** Kelvinlet grab Poisson ratio in `[0, 0.5]` (#177; persisted). */
  sculptGrabPoisson: number;
  /** Composable surface feature filter (#177, #192; persisted). */
  sculptFilter: SculptFilterSettings;
  /** Mirror symmetry axes across local coordinate planes (#192; persisted). */
  sculptSymmetry: SculptSymmetrySettings;
  /**
   * The width, in distance units, of the blend at the heatmap's colour
   * boundaries (fragment shading's `edgeSoftness`); 0 is a hard edge.
   */
  edgeSoftness: number;
  /** Draw every mesh wireframed (a display setting: not undoable). */
  wireframe: boolean;
  /**
   * The shift-clicked meshes in click order: the primary first (it doubles
   * as the store's single selection, so the gizmo and the panels follow
   * it), the Join sources after it.
   */
  multi: readonly MeshHandle[];
  /** The linked MPR state for the selected volume, if any panel shows it. */
  volumeMpr: VolumeMpr | null;
  /** Which repair-issue kinds draw in 3D (a display setting: not undoable). */
  repairOverlays: Record<RepairOverlayKind, boolean>;
  /** The repair panel's latest analysis (the overlay's geometry source). */
  repairAnalysis: RepairAnalysis | null;
  /**
   * The armed inspection tool, if any: ruler (click two vertices, world
   * points that survive placement undo), click-to-query (the picked
   * vertex's coloring value), section plane or clip box.
   */
  inspectTool: InspectTool | null;
  /** The ruler's endpoints in world coordinates (`b` is `null` until the second click). */
  ruler: { a: Vec3; b: Vec3 | null } | null;
  /** The click-to-query hit, if one landed. */
  inspectQuery: InspectQuery | null;
  /** The section plane cut, if one is armed (its handle lives in the store). */
  inspectSection: InspectSection | null;
  /** The axis-aligned clip box in world coordinates, if one is armed. */
  clipBox: { min: Vec3; max: Vec3 } | null;
  /** Heavy loads are decimated on load (#113, via the #118 simplify op). */
  decimateOnLoad: boolean;
  /** The app theme (a display setting: persisted, not undoable). */
  theme: ShowcaseTheme;
  /** Whether the sidebars show (a display setting: persisted, not undoable). */
  leftVisible: boolean;
  rightVisible: boolean;
  /** The sidebar widths, in pixels (a display setting: persisted, not undoable). */
  leftWidth: number;
  rightWidth: number;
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
  /** Active surface field analysis controls in InspectPanel (#195). */
  surfaceField: SurfaceFieldState;
  /** Per-vertex scalar values for fields rendered via the client overlay (Gaussian curvature, WorkerScene thickness/mean curvature). */
  surfaceFieldValues: SurfaceFieldOverlayData | null;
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
  /** Active workspace ribbon tab driving tier-2 shelf and single right inspector (#228). */
  activeTab: WorkbenchTab;
  /** Active editor workspace id ("mesh", "voxel", or registered custom editors). */
  activeEditor: string;
  /** Active single-tool drawer id in the Mesh Editor (`null` when collapsed). */
  activeTool: ActiveToolId | null;
  /** Transient status toast shown in the viewport bottom-left for quick actions. */
  toast: { id: number; message: string; kind: "info" | "success" | "warn" } | null;
  /** Live 3D cutting plane preview state when Plane Cut is open. */
  planeCutPreview: PlaneCutPreview | null;
  /** 2-Point Line Cut & 2+ Point Curvature/Geodesic Seed Segmentation state (#294). */
  segmentCut: SegmentCutState;
  /** Active Inspect Color Map colorbar legend metadata for persistent 3D viewport display (#299). */
  activeColorbar: ActiveColorbarLegend | null;
  /** Labeled undo/redo step timeline synchronized with SceneStore history. */
  historyStack: HistoryStackState;
  /** Whether the bottom history stack timeline bar is expanded. */
  historyOpen: boolean;
  /** Whether sculpt/mask hover restricts to `selection` instead of any visible unlocked mesh (#229). */
  sculptPinToActive: boolean;
  /** Viewport diagnostic shading mode (#232). */
  shadingMode: DiagnosticShadingMode;
  /** Dihedral crease threshold in degrees for Auto-Crease shading (#232). */
  creaseAngleDeg: number;
  /** Extended Mesh Healer 3D defect overlays (#235). */
  healerOverlays: Record<HealerOverlayKind, boolean>;
  /** Latest defect focus request for camera framing (#235). */
  healerFocusRequest: FocusTargetRequest | null;
  /** Whether the Ctrl+K command palette modal is open (#235). */
  commandPaletteOpen: boolean;
  /** Wave 6 feature states (#233, #193, #194, #234, #236). */
  wave6: Wave6State;
  /** The placement helpers' armed surface pick and latest report (#256). */
  placementTool: PlacementToolState;
  /** The align panel's landmark pairs and the symmetry plane on show (#253). */
  alignTool: AlignToolState;
  /** The object info box, its overlays and the angle measure (#257). */
  objectInfo: ObjectInfoState;
  /** The geodesic map's sources, the surface path and their armed pick (#252). */
  surfacePath: SurfacePathToolState;
  /** The build plate and how Arrange fills it (#266; persisted, not undoable). */
  buildPlate: BuildPlate;
  /** The polylines kept as objects, in list order (#268). */
  polylines: readonly Polyline[];
  /** The selected polylines' ids, in click order: what the polyline tools work on (#268). */
  polylineSelection: readonly number[];
  /** The latest action that cannot be undone (or redone), in words, until it is dismissed (#281). */
  historyNotice: { readonly text: string } | null;
  /** Simplified Mesh Editor mode showing only essential everyday tools in a single compact bar. */
  simpleMode: boolean;
}

const PALETTE = [0xd9735f, 0x6ea8d9, 0x8fc46e, 0xc9a0dc, 0xe0b45c, 0x5fc4b8, 0xe08bb0, 0xa3a3f0];

function uncolorOverlapping(
  groups: readonly NamedGroup<MeshHandle>[],
  members: readonly MeshHandle[],
  exceptId?: number,
): NamedGroup<MeshHandle>[] {
  const memberSet = new Set(members);
  return groups.map((g) =>
    g.id !== exceptId && g.colored && g.members.some((m) => memberSet.has(m)) ? { ...g, colored: false } : g,
  );
}

export class AppState {
  #snap: AppSnapshot = {
    items: [],
    jobs: [],
    collision: { a: null, b: null },
    collisionMode: "pair",
    group: { members: [], pairs: "all" },
    checks: [],
    meshGroups: [],
    brushPick: null,
    sculpt: null,
    sculptMask: null,
    sculptMaskShown: true,
    maskPaint: false,
    maskRadius: 0.25,
    sculptMaskNotice: null,
    sculptRemesh: false,
    sculptLiveRemesh: false,
    sculptDyntopo: false,
    sculptDyntopoMode: "brush-relative",
    sculptDyntopoDetail: 0.25,
    sculptMethods: {
      inflate: "averageNormal",
      smooth: "laplacian",
      grab: "sphere",
      twist: "vortex",
    },
    sculptGrabPoisson: 0.4,
    sculptFilter: {
      kind: "none",
      threshold: 0.05,
      contrast: 0.5,
      maxAngleDeg: 45,
    },
    sculptSymmetry: { x: false, y: false, z: false },
    edgeSoftness: 0,
    wireframe: false,
    multi: [],
    volumeMpr: null,
    repairOverlays: { holes: true, nonManifold: true, degenerate: true, components: true },
    repairAnalysis: null,
    inspectTool: null,
    ruler: null,
    inspectQuery: null,
    inspectSection: null,
    clipBox: null,
    decimateOnLoad: true,
    theme: "dark",
    leftVisible: true,
    rightVisible: true,
    leftWidth: DEFAULT_SIDEBAR_WIDTH,
    rightWidth: DEFAULT_SIDEBAR_WIDTH,
    heatmapParams: null,
    heatmapFast: false,
    units: "mm",
    defaultUnits: "mm",
    importScale: NO_IMPORT_SCALE,
    surfaceField: {
      mode: "none",
      mesh: null,
      target: null,
      map: "turbo",
      min: 0,
      max: 10,
      maxDistance: 20,
    },
    surfaceFieldValues: null,
    cameraProjection: "perspective",
    cameraPresetRequest: null,
    cameraDirectionRequest: null,
    cameraStepRequest: null,
    scaleIndicator: "ruler",
    showAxisBasis: true,
    activeTab: "home",
    activeEditor: "mesh",
    activeTool: null,
    toast: null,
    planeCutPreview: null,
    segmentCut: DEFAULT_SEGMENT_CUT,
    activeColorbar: null,
    historyStack: { steps: [], cursor: 0 },
    historyOpen: false,
    sculptPinToActive: false,
    shadingMode: "smooth",
    creaseAngleDeg: 35,
    healerOverlays: { selfIntersections: true, inverted: true, slivers: true },
    healerFocusRequest: null,
    commandPaletteOpen: false,
    wave6: createDefaultWave6State(),
    placementTool: DEFAULT_PLACEMENT_TOOL,
    alignTool: DEFAULT_ALIGN_TOOL,
    objectInfo: DEFAULT_OBJECT_INFO,
    surfacePath: DEFAULT_SURFACE_PATH_TOOL,
    buildPlate: DEFAULT_BUILD_PLATE,
    polylines: [],
    polylineSelection: [],
    historyNotice: null,
    simpleMode: false,
  };

  /** Starts with the stored display settings (`main.tsx` passes them; tests take the defaults). */
  constructor(initial: ShowcaseSettings = defaultSettings()) {
    this.#snap = {
      ...this.#snap,
      theme: initial.theme,
      leftVisible: initial.leftVisible,
      rightVisible: initial.rightVisible,
      leftWidth: initial.leftWidth,
      rightWidth: initial.rightWidth,
      wireframe: initial.wireframe,
      edgeSoftness: initial.edgeSoftness,
      repairOverlays: { ...initial.repairOverlays },
      collisionMode: initial.collisionMode,
      heatmapParams: initial.heatmap === null ? null : { ...initial.heatmap },
      heatmapFast: initial.heatmapFast,
      decimateOnLoad: initial.decimateOnLoad,
      sculptRemesh: initial.sculptEvenOut,
      sculptLiveRemesh: initial.sculptLiveRemesh,
      sculptDyntopo: initial.sculptDyntopo,
      sculptDyntopoMode: initial.sculptDyntopoMode,
      sculptDyntopoDetail: initial.sculptDyntopoDetail,
      maskRadius: initial.maskRadius,
      sculptMethods: { ...initial.sculptMethods },
      sculptGrabPoisson: initial.sculptGrabPoisson,
      sculptFilter: { ...initial.sculptFilter },
      sculptSymmetry: { ...initial.sculptSymmetry },
      units: initial.defaultUnits,
      defaultUnits: initial.defaultUnits,
      cameraProjection: initial.cameraProjection,
      scaleIndicator: initial.scaleIndicator,
      showAxisBasis: initial.showAxisBasis,
      buildPlate: { ...initial.buildPlate },
    };
  }
  /** The pair defaults to the first two meshes added, until it is picked by hand. */
  #autoPick = true;
  /** The group defaults to the first three meshes added (the demo set), until it is ticked by hand. */
  #autoGroup = true;
  readonly #listeners = new Set<() => void>();
  /** Meshes out of the list that undo or redo can bring back (see {@link AppState.follow}). */
  readonly #parked = new Map<MeshHandle, ParkedItem>();
  /** The polyline list's place in the undo history. */
  readonly #polylineHistory = new PolylineHistory();
  #nextItem = 0;
  #nextColor = 0;
  #nextGroup = 1;
  #nextPolyline = 1;
  #nextHistoryStep = 1;
  #pendingHistoryLabel: { label: string; detail?: string } | null = null;

  getSnapshot = (): AppSnapshot => this.#snap;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  #set(patch: Partial<AppSnapshot>): void {
    this.#snap = { ...this.#snap, ...patch };
    for (const l of this.#listeners) {
      l();
    }
  }

  /**
   * Keeps the list in step with the store as undoable adds and removals are
   * undone and redone: a mesh that left the scene leaves the list, and one
   * that is back is listed again as the item it was (name, colour, material,
   * place, groups, and the selection when nothing else is selected). It also
   * notes the actions that cannot be undone. Returns the function that stops
   * it.
   */
  follow(store: SceneStore): () => void {
    this.syncMeshes(store);
    const stop = [
      store.subscribe(() => this.syncMeshes(store)),
      store.onPermanent((step) => this.#notePermanent(store, step)),
    ];
    return () => stop.forEach((f) => f());
  }

  /** Says that a step cannot be undone, or redone (#281). */
  #notePermanent(store: SceneStore, step: PermanentStep): void {
    // Still listed, or just off the list: told before the list follows.
    const nameOf = (mesh: MeshHandle) =>
      (this.#snap.items.find((i) => i.mesh === mesh) ?? this.#parked.get(mesh)?.item)?.name;
    this.#set({ historyNotice: { text: describePermanent(step, nameOf, store.historyBudget) } });
  }

  /** Sets the notice of an action that cannot be undone; `null` dismisses it (#281). */
  setHistoryNotice(text: string | null): void {
    this.#set({ historyNotice: text === null ? null : { text } });
  }

  /** {@link AppState.follow}, once. */
  syncMeshes(store: SceneStore): void {
    const { meshes } = store.getSnapshot();
    for (const item of this.#snap.items) {
      if (meshes.has(item.mesh) || !this.#snap.items.includes(item)) {
        continue;
      }
      // Releasing a colouring notifies the store's listeners, so this call
      // comes back here: the item may have left by then.
      const primary = this.#snap.multi[0] === item.mesh;
      const detached = this.#detach(store, item);
      if (this.#snap.items.includes(item)) {
        this.#leave(store, item, detached, primary);
      }
    }
    // The last to leave first, so that each finds its place.
    let select: MeshHandle | undefined;
    for (const [mesh, parked] of [...this.#parked].reverse()) {
      if (meshes.has(mesh)) {
        this.#relist(parked);
        select = parked.primary ? mesh : select;
      } else if (!store.isRestorable(mesh)) {
        this.#parked.delete(mesh);
      }
    }
    if (select !== undefined && store.getSnapshot().selection === null) {
      this.#set({ multi: [select] });
      store.select(select);
    }
  }

  /** The volumes of the meshes undo or redo can bring back. */
  parkedVolumes(): string[] {
    return [...this.#parked.values()].flatMap(({ item }) => item.volumeId ?? []);
  }

  /**
   * Adds a loaded mesh to the store (its arrays are transferred to a Worker
   * scene) and lists it. With `undoable` the add is an undo step, or part of
   * the open one.
   */
  addMesh(store: SceneStore, loaded: LoadedMesh, options: { undoable?: boolean } = {}): Item {
    const triangles = loaded.indices.length / 3;
    const mesh = store.addMesh(loaded.positions, loaded.indices, {
      ...(options.undoable === true ? { undoable: true } : {}),
      origin: loaded.center,
      ...(loaded.colors ? { colors: loaded.colors } : {}),
      ...(loaded.uvs ? { uvs: loaded.uvs } : {}),
    });
    return this.#registerItem(mesh, {
      name: loaded.name,
      triangles,
      center: loaded.center,
      radius: loaded.radius,
      volumeId: loaded.volumeId,
      preset: loaded.preset,
      importScale: loaded.importScale ?? NO_IMPORT_SCALE,
    });
  }

  /**
   * Registers an already-created `MeshHandle` (from scene ops such as face
   * extraction/splitting, point-cloud reconstruction, drain plugs, or placed
   * stamps) in `items` with a freshly created material.
   */
  adoptSceneMesh(store: SceneStore, mesh: MeshHandle, name: string): Item {
    const existing = this.#snap.items.find((it) => it.mesh === mesh);
    if (existing !== undefined) {
      return existing;
    }
    store.adoptMesh(mesh);
    const views = store.scene.views(mesh);
    const triangles = views.indices().length / 3;
    const pos = views.positions();
    let x0 = Infinity;
    let y0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    let z1 = -Infinity;
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i];
      const y = pos[i + 1];
      const z = pos[i + 2];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (z < z0) z0 = z;
      if (z > z1) z1 = z;
    }
    const radius = x0 <= x1 ? Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 : 1;
    return this.#registerItem(mesh, {
      name,
      triangles,
      center: meshOrigin(store.scene, mesh),
      radius,
      volumeId: null,
      preset: null,
      importScale: NO_IMPORT_SCALE,
    });
  }

  /**
   * Lists a mesh its caller added to the store (or adds empty and fills
   * itself), with the size it has or will have: the triangle count, centre
   * (its origin) and half diagonal.
   */
  listMesh(mesh: MeshHandle, meta: Pick<Item, "name" | "triangles" | "center" | "radius">): Item {
    return this.#registerItem(mesh, { ...meta, volumeId: null, preset: null, importScale: NO_IMPORT_SCALE });
  }

  #registerItem(
    mesh: MeshHandle,
    meta: Pick<Item, "name" | "triangles" | "center" | "radius" | "volumeId" | "preset" | "importScale">,
  ): Item {
    const color = PALETTE[this.#nextColor++ % PALETTE.length];
    // Double-sided: open meshes (and their insides) stay visible.
    const material = new THREE.MeshStandardMaterial({ color, roughness: 0.55, side: THREE.DoubleSide });
    installDiagnosticShader(material);
    const item: Item = {
      id: this.#nextItem++,
      mesh,
      name: meta.name,
      material,
      color,
      triangles: meta.triangles,
      center: meta.center,
      radius: meta.radius,
      volumeId: meta.volumeId,
      preset: meta.preset,
      importScale: meta.importScale,
      locked: false,
      shadingOverride: null,
    };
    let collision = this.#snap.collision;
    if (this.#autoPick) {
      if (collision.a === null) {
        collision = { ...collision, a: mesh };
      } else if (collision.b === null) {
        collision = { ...collision, b: mesh };
        this.#autoPick = false;
      }
    }
    let group = this.#snap.group;
    if (this.#autoGroup && group.members.length < 3) {
      group = { ...group, members: [...group.members, mesh] };
    }
    this.#set({ items: [...this.#snap.items, item], collision, group });
    return item;
  }

  /**
   * Removes a mesh from the store and the list, as an undo step or part of
   * the open one (for good with `undoable: false`), and disposes its
   * material.
   * When it is one of the collision pair, its picker resets; in pair mode
   * the other mesh's colouring (measured to it) stops first, in the same
   * tick: the store would otherwise report the colouring's lost target as
   * an error. It also leaves the contact group (and its pairs); the store
   * takes a removed mesh out of its groups itself, and the other members
   * keep their remaining partners.
   */
  removeMesh(store: SceneStore, item: Item, options: { undoable?: boolean } = {}): void {
    const primary = store.getSnapshot().selection === item.mesh;
    const detached = this.#detach(store, item);
    store.removeMesh(item.mesh, { undoable: options.undoable ?? true });
    // A followed store has had it leave the list already.
    if (this.#snap.items.includes(item)) {
      this.#leave(store, item, detached, primary);
    }
  }

  /**
   * A mesh that left the scene leaves the list (`primary`: it was the primary
   * selection); kept aside while undo or redo can bring it back.
   */
  #leave(
    store: SceneStore,
    item: Item,
    detached: { collision: CollisionPair; group: GroupSetup },
    primary: boolean,
  ): void {
    if (store.isRestorable?.(item.mesh) === true) {
      const { items, collision, group, meshGroups } = this.#snap;
      this.#parked.set(item.mesh, {
        item,
        at: items.indexOf(item),
        primary,
        sides: (["a", "b"] as const).filter((side) => collision[side] === item.mesh),
        grouped: group.members.includes(item.mesh),
        pairs: group.pairs === "all" ? [] : group.pairs.filter(([a, b]) => a === item.mesh || b === item.mesh),
        folders: meshGroups.filter((g) => g.members.includes(item.mesh)).map((g) => g.id),
      });
    }
    item.material.dispose();
    this.#dropLists(item, detached);
  }

  /** Lists a mesh that is back in the scene again, where it was. */
  #relist(parked: ParkedItem): void {
    const { item } = parked;
    this.#parked.delete(item.mesh);
    const items = [...this.#snap.items];
    items.splice(Math.min(parked.at, items.length), 0, item);
    let collision = this.#snap.collision;
    for (const side of parked.sides) {
      if (collision[side] === null) {
        collision = { ...collision, [side]: item.mesh };
      }
    }
    let group = this.#snap.group;
    if (parked.grouped && !group.members.includes(item.mesh)) {
      const members = [...group.members, item.mesh];
      const back = parked.pairs.filter(([a, b]) => members.includes(a) && members.includes(b));
      group = { members, pairs: group.pairs === "all" ? "all" : [...group.pairs, ...back] };
    }
    const meshGroups = restoreMember(this.#snap.meshGroups, parked.folders, item.mesh);
    this.#set({ items, collision, group, meshGroups });
  }

  /**
   * Unpicks a removed mesh from the collision pair (releasing the other
   * mesh's colouring first, in the same tick) and the contact group. The
   * store takes a removed mesh out of its groups itself.
   */
  #detach(store: SceneStore, item: Item): { collision: CollisionPair; group: GroupSetup } {
    let collision = this.#snap.collision;
    if (collision.a === item.mesh || collision.b === item.mesh) {
      const other = collision.a === item.mesh ? collision.b : collision.a;
      const shown = other !== null && other !== item.mesh && store.getSnapshot().meshes.has(other);
      if (this.#snap.collisionMode === "pair" && shown) {
        store.setDisplay(other, { coloring: null });
      }
      collision = { a: collision.a === item.mesh ? null : collision.a, b: collision.b === item.mesh ? null : collision.b };
    }
    const { members, pairs } = this.#snap.group;
    return {
      collision,
      group: {
        members: members.filter((m) => m !== item.mesh),
        pairs: pairs === "all" ? "all" : pairs.filter(([a, b]) => a !== item.mesh && b !== item.mesh),
      },
    };
  }

  #dropLists(item: Item, detached: { collision: CollisionPair; group: GroupSetup }): void {
    const prevWave6 = this.#snap.wave6;
    const hasSelected = item.id in prevWave6.select.selectedByMesh;
    const stampCleared = prevWave6.printPrep.placeParams.stampMeshId === item.id;
    let wave6 = prevWave6;
    if (hasSelected || stampCleared) {
      let select = prevWave6.select;
      if (hasSelected) {
        const { [item.id]: _dropped, ...rest } = prevWave6.select.selectedByMesh;
        select = { ...prevWave6.select, selectedByMesh: rest };
      }
      let printPrep = prevWave6.printPrep;
      if (stampCleared) {
        printPrep = {
          ...prevWave6.printPrep,
          placeParams: { ...prevWave6.printPrep.placeParams, stampMeshId: null },
        };
      }
      wave6 = { ...prevWave6, select, printPrep };
    }
    this.#set({
      items: this.#snap.items.filter((i) => i !== item),
      collision: detached.collision,
      group: detached.group,
      checks: this.#snap.checks.filter((m) => m !== item.mesh),
      multi: this.#snap.multi.filter((m) => m !== item.mesh),
      meshGroups: dropMember(this.#snap.meshGroups, item.mesh),
      sculpt: this.#snap.sculpt?.mesh === item.mesh ? null : this.#snap.sculpt,
      sculptMask: this.#snap.sculptMask?.mesh === item.mesh ? null : this.#snap.sculptMask,
      maskPaint: this.#snap.sculptMask?.mesh === item.mesh ? false : this.#snap.maskPaint,
      sculptMaskNotice: this.#snap.sculptMask?.mesh === item.mesh ? null : this.#snap.sculptMaskNotice,
      repairAnalysis: this.#snap.repairAnalysis?.mesh === item.mesh ? null : this.#snap.repairAnalysis,
      inspectQuery: this.#snap.inspectQuery?.mesh === item.mesh ? null : this.#snap.inspectQuery,
      surfaceField:
        this.#snap.surfaceField.mesh === item.mesh || this.#snap.surfaceField.target === item.mesh
          ? {
              ...this.#snap.surfaceField,
              mesh: this.#snap.surfaceField.mesh === item.mesh ? null : this.#snap.surfaceField.mesh,
              target: this.#snap.surfaceField.target === item.mesh ? null : this.#snap.surfaceField.target,
              mode: this.#snap.surfaceField.mesh === item.mesh ? "none" : this.#snap.surfaceField.mode,
            }
          : this.#snap.surfaceField,
      surfaceFieldValues:
        this.#snap.surfaceFieldValues?.mesh === item.mesh ? null : this.#snap.surfaceFieldValues,
      healerFocusRequest:
        this.#snap.healerFocusRequest?.mesh === item.mesh ? null : this.#snap.healerFocusRequest,
      wave6,
    });
  }

  /** Picks the collision pair's `side` (by hand: no more defaults). */
  pick(side: keyof CollisionPair, mesh: MeshHandle | null): void {
    this.#autoPick = false;
    this.#set({ collision: { ...this.#snap.collision, [side]: mesh } });
  }

  /** Switches the collision panel between the pair and the contact group. */
  setCollisionMode(mode: CollisionMode): void {
    this.#set({ collisionMode: mode });
  }

  /** Ticks (`on`) or unticks a mesh as a group member (by hand: no more defaults), kept in list order. */
  setGroupMember(mesh: MeshHandle, on: boolean): void {
    this.#autoGroup = false;
    const { members, pairs } = this.#snap.group;
    const next = on
      ? this.#snap.items.map((i) => i.mesh).filter((m) => m === mesh || members.includes(m))
      : members.filter((m) => m !== mesh);
    this.#set({ group: { members: next, pairs } });
  }

  /** Sets which group members are measured to each other: `"all"`, or the listed pairs. */
  setGroupPairs(pairs: GroupSetup["pairs"]): void {
    this.#set({ group: { ...this.#snap.group, pairs } });
  }

  /** Replaces the active collision group setup directly (disables auto-grouping). */
  setGroup(group: GroupSetup): void {
    this.#autoGroup = false;
    this.#set({ group });
  }

  /** Ticks (`on`) or unticks a mesh in the list, kept in list order. */
  toggleCheck(mesh: MeshHandle, on: boolean): void {
    const order = this.#snap.items.map((i) => i.mesh);
    this.#set({ checks: toggleCheck(this.#snap.checks, order, mesh, on) });
  }

  /** Groups the ticked meshes under `name` (blank for `Group <n>`). Needs at least one tick. */
  createGroup(name: string): void {
    const members = this.#snap.checks;
    if (members.length === 0) {
      return;
    }
    const id = this.#nextGroup++;
    this.#set({ meshGroups: createGroup(this.#snap.meshGroups, id, name, `Group ${id}`, members) });
  }

  /**
   * Creates an occlusion/clearance Analyze Group from explicit `members` (deduplicated)
   * and immediately enables contact/clearance heatmap coloring (`colored: true`).
   */
  createAnalyzeGroup(members: readonly MeshHandle[], name?: string): number | null {
    const live = new Set(this.#snap.items.map((i) => i.mesh));
    const unique: MeshHandle[] = [];
    const seen = new Set<MeshHandle>();
    for (const m of members) {
      if (live.has(m) && !seen.has(m)) {
        seen.add(m);
        unique.push(m);
      }
    }
    if (unique.length < 2) {
      return null;
    }
    const id = this.#nextGroup++;
    const cleared = uncolorOverlapping(this.#snap.meshGroups, unique);
    const nextGroups = setColored(
      createGroup(cleared, id, name ?? "", `Analyze ${id}`, unique),
      id,
      true,
    );
    this.#set({ meshGroups: nextGroups });
    return id;
  }

  /** Appends additional members to an existing group. */
  addMembersToGroup(id: number, members: readonly MeshHandle[]): void {
    const nextGroups = addMembersToGroup(this.#snap.meshGroups, id, members);
    if (nextGroups !== this.#snap.meshGroups) {
      this.#set({ meshGroups: nextGroups });
    }
  }

  /** Renames an existing group. */
  renameGroup(id: number, name: string): void {
    const nextGroups = renameGroup(this.#snap.meshGroups, id, name);
    if (nextGroups !== this.#snap.meshGroups) {
      this.#set({ meshGroups: nextGroups });
    }
  }

  /** Removes the named group `id` (its meshes stay). */
  removeGroup(id: number): void {
    this.#set({ meshGroups: removeGroup(this.#snap.meshGroups, id) });
  }

  /** Colours (`on`) or uncolours the named group `id` by its contacts. */
  setGroupColored(id: number, on: boolean): void {
    let base = this.#snap.meshGroups;
    if (on) {
      const target = base.find((g) => g.id === id);
      if (target) {
        base = uncolorOverlapping(base, target.members, id);
      }
    }
    this.#set({ meshGroups: setColored(base, id, on) });
  }

  /** Arms, lands or clears (`null`) the brush-center pick. */
  setBrushPick(pick: BrushPick | null): void {
    this.#set({ brushPick: pick });
  }

  /** Arms the sculpt brush, updates it while armed, or disarms it (`null`). */
  setSculpt(sculpt: SculptBrush | null): void {
    this.#set({ sculpt });
  }

  /** Stores the painted mask (`null` clears it by hand, and clears its notice). */
  setSculptMask(mask: SculptMask | null): void {
    this.#set(mask === null ? { sculptMask: null, sculptMaskNotice: null } : { sculptMask: mask });
  }

  /** Shows (`true`) or hides the mask's tint; the mask itself stays. */
  setSculptMaskShown(on: boolean): void {
    this.#set({ sculptMaskShown: on });
  }

  /** Arms (`true`) or disarms the mask paint. */
  setMaskPaint(on: boolean): void {
    this.#set({ maskPaint: on });
  }

  /** Sets the mask paint radius, in mesh units. */
  setMaskRadius(radius: number): void {
    this.#set({ maskRadius: radius });
  }

  /**
   * Reports a mask cleared against its will (a topology edit took a masked
   * vertex): the loud half of the mask contract, shown by the toolbox until
   * the next paint or hand clear.
   */
  setSculptMaskNotice(notice: string | null): void {
    this.#set({ sculptMaskNotice: notice });
  }

  /** Sets the shift-clicked meshes, primary first (see `selectMesh`). */
  setMulti(multi: readonly MeshHandle[]): void {
    this.#set({ multi });
  }

  /** Sets or clears (`null`) the linked MPR state. */
  setVolumeMpr(mpr: VolumeMpr | null): void {
    this.#set({ volumeMpr: mpr });
  }

  /** Whether a stroke's end remeshes its region. */
  setSculptRemesh(on: boolean): void {
    this.#set({ sculptRemesh: on });
  }

  /** Whether a stroke is remeshed live while it paints. */
  setSculptLiveRemesh(on: boolean): void {
    this.#set({ sculptLiveRemesh: on });
  }

  /** Enables or disables Dynamic Topology during sculpt strokes (#212; persisted). */
  setSculptDyntopo(on: boolean): void {
    this.#set({ sculptDyntopo: on });
  }

  /** Sets the Dynamic Topology split/collapse mode (#212; persisted). */
  setSculptDyntopoMode(mode: DyntopoMode): void {
    this.#set({ sculptDyntopoMode: mode });
  }

  /** Sets the Dynamic Topology detail ratio clamped to `[0.01, 2]` (#212; persisted). */
  setSculptDyntopoDetail(detail: number): void {
    if (!Number.isFinite(detail)) {
      return;
    }
    this.#set({ sculptDyntopoDetail: Math.min(2, Math.max(0.01, detail)) });
  }

  /** Updates per-brush sculpt algorithm selections (persisted). */
  setSculptMethods(patch: Partial<SculptMethods>): void {
    this.#set({ sculptMethods: { ...this.#snap.sculptMethods, ...patch } });
  }

  /** Updates the Kelvinlet grab Poisson ratio in `[0, 0.5]` (persisted). */
  setSculptGrabPoisson(poisson: number): void {
    if (!Number.isFinite(poisson)) {
      return;
    }
    this.#set({ sculptGrabPoisson: Math.min(0.5, Math.max(0, poisson)) });
  }

  /** Updates composable surface filter settings clamped to `settings.ts` bounds (persisted). */
  setSculptFilter(patch: Partial<SculptFilterSettings>): void {
    const cur = this.#snap.sculptFilter;
    const kind =
      patch.kind === "none" || patch.kind === "peaksOnly" || patch.kind === "valleysOnly" || patch.kind === "normalAngle"
        ? patch.kind
        : cur.kind;
    const threshold =
      patch.threshold !== undefined && Number.isFinite(patch.threshold)
        ? Math.min(1, Math.max(0, patch.threshold))
        : cur.threshold;
    const contrast =
      patch.contrast !== undefined && Number.isFinite(patch.contrast)
        ? Math.min(1, Math.max(0, patch.contrast))
        : cur.contrast;
    const maxAngleDeg =
      patch.maxAngleDeg !== undefined && Number.isFinite(patch.maxAngleDeg) && patch.maxAngleDeg > 0
        ? Math.min(180, patch.maxAngleDeg)
        : cur.maxAngleDeg;
    this.#set({ sculptFilter: { kind, threshold, contrast, maxAngleDeg } });
  }

  /** Updates mirror symmetry axis toggles (persisted). */
  setSculptSymmetry(patch: Partial<SculptSymmetrySettings>): void {
    this.#set({ sculptSymmetry: { ...this.#snap.sculptSymmetry, ...patch } });
  }

  /** Sets the heatmap's boundary softness (a display setting: not undoable). */
  setEdgeSoftness(width: number): void {
    this.#set({ edgeSoftness: width });
  }

  /** Draws every mesh wireframed or solid (a display setting: not undoable). */
  setWireframe(on: boolean): void {
    this.#set({
      wireframe: on,
      ...(on === false && this.#snap.shadingMode === "wireframeShaded" ? { shadingMode: "smooth" } : {}),
    });
  }

  /** Sets the active workspace ribbon tab (#228). */
  setActiveTab(activeTab: WorkbenchTab): void {
    if (this.#snap.activeTab !== activeTab) {
      this.#set({ activeTab });
    }
  }

  /** Switches the active editor workspace ("mesh", "voxel", or registered custom editors). */
  setActiveEditor(activeEditor: string): void {
    if (this.#snap.activeEditor !== activeEditor) {
      this.#set({ activeEditor });
    }
  }

  /** Opens or closes the Mesh Editor single-tool right drawer. */
  setActiveTool(activeTool: ActiveToolId | null): void {
    const needReveal = activeTool !== null && !this.#snap.rightVisible;
    if (this.#snap.activeTool !== activeTool || needReveal) {
      this.#set({
        activeTool,
        ...(needReveal ? { rightVisible: true } : {}),
        ...(activeTool !== "planeCut" && this.#snap.planeCutPreview !== null ? { planeCutPreview: null } : {}),
        ...(activeTool !== "segmentCut" && this.#snap.segmentCut.armed
          ? { segmentCut: { ...this.#snap.segmentCut, armed: false } }
          : {}),
      });
    }
  }

  /** Toggles a tool in the Mesh Editor single-tool right drawer. */
  toggleActiveTool(tool: ActiveToolId): void {
    if (this.#snap.activeTool === tool && this.#snap.rightVisible) {
      this.setActiveTool(null);
    } else {
      this.setActiveTool(tool);
    }
  }

  /** Displays a transient bottom-left action toast in the workspace. */
  showToast(message: string, kind: "info" | "success" | "warn" = "info"): void {
    const id = (this.#snap.toast?.id ?? 0) + 1;
    this.#set({ toast: { id, message, kind } });
  }

  /** Dismisses the active action toast (optionally only if its id matches). */
  clearToast(id?: number): void {
    if (this.#snap.toast === null) {
      return;
    }
    if (id !== undefined && this.#snap.toast.id !== id) {
      return;
    }
    this.#set({ toast: null });
  }

  /** Enables or disables the simplified single-strip Mesh Editor mode. */
  setSimpleMode(simpleMode: boolean): void {
    if (this.#snap.simpleMode !== simpleMode) {
      this.#set({ simpleMode });
    }
  }

  /** Toggles simplified Mesh Editor mode. */
  toggleSimpleMode(): void {
    this.setSimpleMode(!this.#snap.simpleMode);
  }

  /** Updates or clears the live 3D Plane Cut preview plane. */
  setPlaneCutPreview(planeCutPreview: PlaneCutPreview | null): void {
    this.#set({ planeCutPreview });
  }

  /** Partially updates the 2-Point Segment & Cut tool state (#294). */
  patchSegmentCut(patch: Partial<SegmentCutState>): void {
    this.#set({ segmentCut: { ...this.#snap.segmentCut, ...patch } });
  }

  /** Resets the 2-Point Segment & Cut tool state cleanly. */
  resetSegmentCut(): void {
    this.#set({ segmentCut: DEFAULT_SEGMENT_CUT });
  }

  /** Updates or clears the active Inspect Color Map colorbar legend (#299). */
  setActiveColorbar(activeColorbar: ActiveColorbarLegend | null): void {
    this.#set({ activeColorbar });
  }

  /** Appends a labeled step to the history timeline, truncating any undone redo branch. */
  pushHistoryStep(label: string, detail?: string): void {
    const cur = this.#snap.historyStack;
    const base = cur.steps.slice(0, cur.cursor);
    const nextStep: HistoryStackStep = {
      id: this.#nextHistoryStep++,
      label,
      ...(detail === undefined ? {} : { detail }),
      at: Date.now(),
    };
    const combined = [...base, nextStep];
    const trimmed = combined.length > 100 ? combined.slice(combined.length - 100) : combined;
    this.#set({
      historyStack: {
        steps: trimmed,
        cursor: trimmed.length,
      },
    });
  }

  /** Moves the history timeline cursor by `delta` (`-1` on undo, `+1` on redo). */
  moveHistoryCursor(delta: number): void {
    const cur = this.#snap.historyStack;
    const nextCursor = Math.max(0, Math.min(cur.steps.length, cur.cursor + delta));
    if (nextCursor !== cur.cursor) {
      this.#set({
        historyStack: {
          steps: cur.steps,
          cursor: nextCursor,
        },
      });
    }
  }

  /** Clears the history timeline (e.g. when a new project resets scene history). */
  resetHistoryStack(): void {
    this.#pendingHistoryLabel = null;
    if (this.#snap.historyStack.steps.length > 0 || this.#snap.historyStack.cursor !== 0) {
      this.#set({ historyStack: { steps: [], cursor: 0 } });
    }
  }

  /** Registers an explicit label/detail override for the currently closing coalesced history step. */
  setPendingHistoryLabel(label: string, detail?: string): void {
    this.#pendingHistoryLabel = detail === undefined ? { label } : { label, detail };
  }

  /** Reads and clears any pending coalesced history step label override. */
  consumePendingHistoryLabel(): { label: string; detail?: string } | null {
    const pending = this.#pendingHistoryLabel;
    this.#pendingHistoryLabel = null;
    return pending;
  }

  /** Expands or collapses the bottom history stack tray. */
  setHistoryOpen(historyOpen: boolean): void {
    if (this.#snap.historyOpen !== historyOpen) {
      this.#set({ historyOpen });
    }
  }

  /** Sets whether sculpt/mask paint restricts hover to `selection` (#229). */
  setSculptPinToActive(sculptPinToActive: boolean): void {
    this.#set({ sculptPinToActive });
  }

  /** Sets the viewport diagnostic shading mode (#232). */
  setShadingMode(shadingMode: DiagnosticShadingMode): void {
    this.#set({
      shadingMode,
      ...(shadingMode === "wireframeShaded" ? {} : {}),
    });
  }

  /** Sets the dihedral crease threshold (degrees) for Auto-Crease shading (#232). */
  setCreaseAngleDeg(deg: number): void {
    if (!Number.isFinite(deg)) {
      return;
    }
    this.#set({ creaseAngleDeg: Math.min(175, Math.max(5, deg)) });
  }

  /** Toggles an extended Mesh Healer defect overlay (#235). */
  setHealerOverlay(kind: HealerOverlayKind, on: boolean): void {
    if (this.#snap.healerOverlays[kind] === on) {
      return;
    }
    this.#set({ healerOverlays: { ...this.#snap.healerOverlays, [kind]: on } });
  }

  /** Frames the camera onto a defect cluster or world sphere on `mesh` (#235). */
  focusDefect(mesh: MeshHandle, center: Vec3, radius: number): void {
    const prevN = this.#snap.healerFocusRequest?.n ?? 0;
    this.#set({
      healerFocusRequest: { mesh, center: [center[0], center[1], center[2]], radius: Math.max(1e-3, radius), n: prevN + 1 },
    });
  }

  /** Opens or closes the Ctrl+K command search palette (#235). */
  setCommandPaletteOpen(commandPaletteOpen: boolean): void {
    if (this.#snap.commandPaletteOpen !== commandPaletteOpen) {
      this.#set({ commandPaletteOpen });
    }
  }

  /** Arms or clears (`pick: null`) a placement helper's surface pick, or sets its report (#256). */
  setPlacementTool(patch: Partial<PlacementToolState>): void {
    this.#set({ placementTool: { ...this.#snap.placementTool, ...patch } });
  }

  /** Sets the align panel's landmark pairs (`landmarks: null` clears them) or symmetry plane (#253). */
  setAlignTool(patch: Partial<AlignToolState>): void {
    this.#set({ alignTool: { ...this.#snap.alignTool, ...patch } });
  }

  /** Updates the object info box, its overlays or the angle measure's points (#257; display state, not undoable). */
  setObjectInfo(patch: Partial<ObjectInfoState>): void {
    this.#set({ objectInfo: { ...this.#snap.objectInfo, ...patch } });
  }

  /** Changes the geodesic map and surface path state: picks, the armed pick, the method (#252). */
  setSurfacePath(patch: Partial<SurfacePathToolState>): void {
    this.#set({ surfacePath: { ...this.#snap.surfacePath, ...patch } });
  }

  /** Changes the build plate: its size, place, spacing, or whether it shows (#266; not undoable). */
  setBuildPlate(patch: Partial<BuildPlate>): void {
    this.#set({ buildPlate: { ...this.#snap.buildPlate, ...patch } });
  }

  /**
   * Replaces the polyline list as an undo step, or as part of the open one
   * (#268). `select` becomes the selection; without it, the selected ones
   * still listed stay selected.
   */
  editPolylines(store: SceneStore, polylines: readonly Polyline[], select?: readonly number[]): void {
    const before = this.#snap.polylines;
    this.#polylineHistory.record(store, before, polylines, (edit) => this.#setPolylines(edit(this.#snap.polylines)));
    this.#setPolylines(polylines, select);
  }

  /** Replaces the polyline list for good, as opening a project does (#268): no undo changes it back. */
  resetPolylines(polylines: readonly Polyline[]): void {
    this.#polylineHistory.reset();
    this.#setPolylines(polylines, []);
  }

  #setPolylines(polylines: readonly Polyline[], select: readonly number[] = this.#snap.polylineSelection): void {
    const ids = new Set(polylines.map((p) => p.id));
    this.#set({ polylines, polylineSelection: select.filter((id) => ids.has(id)) });
  }

  /** An id for a new polyline, never used before (#268). */
  newPolylineId(): number {
    return this.#nextPolyline++;
  }

  /** Selects polylines by id (#268). */
  selectPolylines(ids: readonly number[]): void {
    this.#set({ polylineSelection: ids });
  }

  /** Renames, recolours, shows or hides polylines (#268; display state, not undoable). */
  setPolylineDisplay(ids: readonly number[], patch: Partial<PolylineDisplay>): void {
    const on = new Set(ids);
    this.#set({ polylines: this.#snap.polylines.map((p) => (on.has(p.id) ? { ...p, ...patch } : p)) });
  }

  /** Locks or unlocks a mesh against move/rotate/scale and sculpt/mask edits (#235). */
  setMeshLocked(mesh: MeshHandle, locked: boolean): void {
    let changed = false;
    const items = this.#snap.items.map((item) => {
      if (item.mesh !== mesh || item.locked === locked) {
        return item;
      }
      changed = true;
      return { ...item, locked };
    });
    if (changed) {
      this.#set({ items });
    }
  }

  /** Sets or clears a per-mesh diagnostic shading override (#235). */
  setMeshShadingOverride(mesh: MeshHandle, shadingOverride: DiagnosticShadingMode | null): void {
    let changed = false;
    const items = this.#snap.items.map((item) => {
      if (item.mesh !== mesh || item.shadingOverride === shadingOverride) {
        return item;
      }
      changed = true;
      return { ...item, shadingOverride };
    });
    if (changed) {
      this.#set({ items });
    }
  }

  /** Renames a mesh in the scene tree (display metadata, trimmed, non-empty). */
  renameMesh(mesh: MeshHandle, name: string): void {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      return;
    }
    let changed = false;
    const items = this.#snap.items.map((item) => {
      if (item.mesh !== mesh || item.name === trimmed) {
        return item;
      }
      changed = true;
      return { ...item, name: trimmed };
    });
    if (changed) {
      this.#set({ items });
    }
  }

  /** Draws (`on`) or hides a repair-issue kind in 3D (a display setting: not undoable). */
  setRepairOverlay(kind: RepairOverlayKind, on: boolean): void {
    if (this.#snap.repairOverlays[kind] === on) {
      return;
    }
    this.#set({ repairOverlays: { ...this.#snap.repairOverlays, [kind]: on } });
  }

  /** Shares the repair panel's latest analysis with the 3D overlay (`null` clears it). */
  setRepairAnalysis(analysis: RepairAnalysis | null): void {
    this.#set({ repairAnalysis: analysis });
  }

  /** Arms the inspection tool (`null` disarms it, keeping its results). */
  setInspectTool(tool: InspectTool | null): void {
    this.#set({ inspectTool: tool });
  }

  /** Sets the ruler's endpoints in world coordinates (`null` clears it). */
  setRuler(ruler: { a: Vec3; b: Vec3 | null } | null): void {
    this.#set({ ruler });
  }

  /** Records a click-to-query hit (`null` clears it). */
  setInspectQuery(query: InspectQuery | null): void {
    this.#set({ inspectQuery: query });
  }

  /** Shares the inspect section plane with the 3D gizmo (`null` clears it). */
  setInspectSection(section: InspectSection | null): void {
    this.#set({ inspectSection: section });
  }

  /** Sets the axis-aligned clip box in world coordinates (`null` clears it). */
  setClipBox(box: { min: Vec3; max: Vec3 } | null): void {
    this.#set({ clipBox: box });
  }

  /** Updates the Inspect surface field analysis controls (#195). */
  setSurfaceField(patch: Partial<SurfaceFieldState>): void {
    this.#set({ surfaceField: { ...this.#snap.surfaceField, ...patch } });
  }

  /** Sets or clears client-evaluated surface field overlay values (#195). */
  setSurfaceFieldValues(values: SurfaceFieldOverlayData | null): void {
    this.#set({ surfaceFieldValues: values });
  }

  /** Switches the viewport camera projection mode (#195). */
  setCameraProjection(cameraProjection: CameraProjection): void {
    if (this.#snap.cameraProjection !== cameraProjection) {
      this.#set({ cameraProjection });
    }
  }

  /** Toggles between Perspective and Orthographic projection (#195). */
  toggleCameraProjection(): CameraProjection {
    const next: CameraProjection = this.#snap.cameraProjection === "perspective" ? "orthographic" : "perspective";
    this.#set({ cameraProjection: next });
    return next;
  }

  /** Requests the viewport to frame the scene from a standard camera preset (#195). */
  requestCameraPreset(preset: CameraPreset): void {
    const prevN = this.#snap.cameraPresetRequest?.n ?? 0;
    this.#set({ cameraPresetRequest: { preset, n: prevN + 1 } });
  }

  /** Requests the viewport to orbit/snap along an arbitrary ViewCube direction (#232). */
  requestCameraDirection(dir: readonly [number, number, number], up: readonly [number, number, number]): void {
    const prevN = this.#snap.cameraDirectionRequest?.n ?? 0;
    this.#set({ cameraDirectionRequest: { dir: [...dir], up: [...up], n: prevN + 1 } });
  }

  /** Requests a navigation cube arrow step: an orbit or a roll of the view (#255). */
  requestCameraStep(step: CameraStep): void {
    const prevN = this.#snap.cameraStepRequest?.n ?? 0;
    this.#set({ cameraStepRequest: { ...step, n: prevN + 1 } });
  }

  /** Sets the viewport's scale indicator (#255; a display setting: persisted, not undoable). */
  setScaleIndicator(scaleIndicator: ScaleIndicator): void {
    this.#set({ scaleIndicator });
  }

  /** Shows or hides the XYZ axis basis (#255; a display setting: persisted, not undoable). */
  setShowAxisBasis(showAxisBasis: boolean): void {
    this.#set({ showAxisBasis });
  }

  /** Whether heavy loads are decimated on load (the mesh list's checkbox). */
  setDecimateOnLoad(on: boolean): void {
    this.#set({ decimateOnLoad: on });
  }

  /** Sets the app theme (a display setting: persisted, not undoable). */
  setTheme(theme: ShowcaseTheme): void {
    this.#set({ theme });
  }

  /** Shows or hides the left sidebar (a display setting: persisted, not undoable). */
  setLeftVisible(visible: boolean): void {
    this.#set({ leftVisible: visible });
  }

  /** Shows or hides the right sidebar (a display setting: persisted, not undoable). */
  setRightVisible(visible: boolean): void {
    this.#set({ rightVisible: visible });
  }

  /** Sets the left sidebar's width in pixels, clamped (a display setting: persisted, not undoable). */
  setLeftWidth(width: number): void {
    this.#set({ leftWidth: clampSidebarWidth(width) });
  }

  /** Sets the right sidebar's width in pixels, clamped (a display setting: persisted, not undoable). */
  setRightWidth(width: number): void {
    this.#set({ rightWidth: clampSidebarWidth(width) });
  }

  /** Sets the heatmap sliders (`null`: follow the meshes' scale). Persisted: last-used. */
  setHeatmapParams(params: HeatmapParams | null): void {
    this.#set({ heatmapParams: params });
  }

  /** Sets fast heatmap mode (bounded fields). Persisted: last-used, not undoable. */
  setHeatmapFast(fast: boolean): void {
    this.#set({ heatmapFast: fast });
  }

  /** The display unit picked by hand: this project's, and the default from here on. Text only. */
  setUnits(units: LengthUnit): void {
    this.#set({ units, defaultUnits: units });
  }

  /** The display unit of a project just opened; `undefined` (an older file) takes the default, which it never changes. */
  setProjectUnits(units: LengthUnit | undefined): void {
    this.#set({ units: units ?? this.#snap.defaultUnits });
  }

  /** Sets what files loaded from here on are assumed to be in. Meshes already loaded stay as they are. */
  setImportScale(importScale: ImportScale): void {
    this.#set({ importScale });
  }

  /**
   * Restores every persisted display setting to its default (the status
   * bar's "reset to defaults" button). Meshes, selection and history stay.
   */
  resetDisplaySettings(): void {
    const d = defaultSettings();
    this.#set({
      theme: d.theme,
      leftVisible: d.leftVisible,
      rightVisible: d.rightVisible,
      leftWidth: d.leftWidth,
      rightWidth: d.rightWidth,
      wireframe: d.wireframe,
      edgeSoftness: d.edgeSoftness,
      repairOverlays: { ...d.repairOverlays },
      collisionMode: d.collisionMode,
      heatmapParams: d.heatmap,
      heatmapFast: d.heatmapFast,
      decimateOnLoad: d.decimateOnLoad,
      sculptRemesh: d.sculptEvenOut,
      sculptLiveRemesh: d.sculptLiveRemesh,
      sculptDyntopo: d.sculptDyntopo,
      sculptDyntopoMode: d.sculptDyntopoMode,
      sculptDyntopoDetail: d.sculptDyntopoDetail,
      maskRadius: d.maskRadius,
      sculptMethods: { ...d.sculptMethods },
      sculptGrabPoisson: d.sculptGrabPoisson,
      sculptFilter: { ...d.sculptFilter },
      sculptSymmetry: { ...d.sculptSymmetry },
      units: d.defaultUnits,
      defaultUnits: d.defaultUnits,
      importScale: NO_IMPORT_SCALE,
      shadingMode: "smooth",
      creaseAngleDeg: 35,
      healerOverlays: { selfIntersections: true, inverted: true, slivers: true },
      sculptPinToActive: false,
      cameraProjection: d.cameraProjection,
      scaleIndicator: d.scaleIndicator,
      showAxisBasis: d.showAxisBasis,
      buildPlate: d.buildPlate,
    });
  }

  setJob(job: Job): void {
    const jobs = this.#snap.jobs.some((j) => j.id === job.id)
      ? this.#snap.jobs.map((j) => (j.id === job.id ? job : j))
      : [...this.#snap.jobs, job];
    this.#set({ jobs });
  }

  dropJob(id: number): void {
    this.#set({ jobs: this.#snap.jobs.filter((j) => j.id !== id) });
  }

  /** Updates the Wave 6 state slice cleanly via partial object or updater callback. */
  updateWave6(patch: Partial<Wave6State> | ((prev: Wave6State) => Wave6State)): void {
    const next = typeof patch === "function" ? patch(this.#snap.wave6) : { ...this.#snap.wave6, ...patch };
    this.#set({ wave6: next });
  }

  /** Disarms any active Wave 6 viewport interaction tool while preserving results. */
  disarmWave6Tools(): void {
    const w = this.#snap.wave6;
    if (w.select.activeTool === null && w.deform.activeTool === null && w.printPrep.activeTool === null) {
      return;
    }
    this.#set({
      wave6: {
        ...w,
        select: w.select.activeTool === null ? w.select : { ...w.select, activeTool: null },
        deform: w.deform.activeTool === null ? w.deform : { ...w.deform, activeTool: null },
        printPrep: w.printPrep.activeTool === null ? w.printPrep : { ...w.printPrep, activeTool: null },
      },
    });
  }
}

/** A slice of the app state; the component re-renders when it changes (`Object.is`). */
export function useApp<T>(app: AppState, select: (s: AppSnapshot) => T): T {
  const getSlice = () => select(app.getSnapshot());
  return useSyncExternalStore(app.subscribe, getSlice, getSlice);
}
