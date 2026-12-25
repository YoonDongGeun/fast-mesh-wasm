// Headless document types for `EditorDocument` (single source of truth for
// scene items, groups, polylines, collision/boolean/align pairs, symmetry,
// surface field, and what was measured). Zero React, Three.js, or DOM imports.
import type {
  CollisionRule,
  ContourSlice,
  FieldHandle,
  FittedPrimitiveReport,
  MeasureResult,
  MeshHandle,
  PackedPointCloud,
  SectionHandle,
  SectionPlane,
} from "fast-mesh-wasm";
import type { SymmetryPlaneShown } from "../../shared/domain/align-types";
import type { NamedGroup } from "../../shared/domain/groups";
import type { Polyline } from "../../shared/domain/polyline";
import type { SculptMask } from "../../shared/domain/sculpt-types";
import type { Vec3 } from "../../shared/domain/vec3";
import type {
  CollisionMode,
  CollisionPair,
  GroupSetup,
  Item,
  RepairAnalysis,
  SurfaceFieldOverlayData,
  SurfaceFieldState,
} from "../state/types";

export type { CollisionPair, GroupSetup, Item, NamedGroup, SymmetryPlaneShown };

/** Finite scalar summary over a surface field's vertex values. */
export interface FieldSummary {
  readonly min: number;
  readonly max: number;
  readonly mean: number;
  readonly count: number;
}

/** Active native/overlay surface field binding tracked by `EditorDocument`. */
export interface ActiveSurfaceFieldRef {
  readonly mesh: MeshHandle | null;
  readonly field: FieldHandle | null;
  readonly target: MeshHandle | null;
}

/** Boolean target/source mesh handles owned by `EditorDocument`. */
export interface BoolPair {
  readonly target: MeshHandle | null;
  readonly source: MeshHandle | null;
}

/** Alignment moving/fixed mesh handles owned by `EditorDocument`. */
export interface AlignPair {
  readonly moving: MeshHandle | null;
  readonly fixed: MeshHandle | null;
}

/** A distance measured in the world; `b` is `null` until it is clicked. */
export interface Ruler {
  readonly a: Vec3;
  readonly b: Vec3 | null;
}

/** The plane that cuts the meshes open, and the engine's name for it. */
export interface InspectSection {
  readonly handle: SectionHandle;
  readonly plane: SectionPlane;
}

/** A box in the world, along its axes, outside of which nothing is drawn. */
export interface ClipBox {
  readonly min: Vec3;
  readonly max: Vec3;
}

/** What the colours on a mesh mean. */
export interface ActiveColorbarLegend {
  readonly title: string;
  readonly unit: string;
  readonly gradient: string;
  readonly ticks: readonly string[];
  readonly band: { readonly color: string; readonly label: string } | null;
}

/** All 8 metrology fields consolidated onto `EditorDocument` (with owning `mesh` handles). */
export interface DocumentMetrologyState {
  readonly fittedPrimitive: { readonly mesh: MeshHandle; readonly report: FittedPrimitiveReport } | null;
  readonly showPrimitiveOverlay: boolean;
  readonly contourSlices: { readonly mesh: MeshHandle; readonly slices: readonly ContourSlice[] } | null;
  readonly showContoursOverlay: boolean;
  readonly measure: { readonly mesh: MeshHandle; readonly result: MeasureResult } | null;
  readonly pointCloud: PackedPointCloud | null;
  readonly showPointCloudOverlay: boolean;
  readonly pointCloudReport: string | null;
}

export interface EditorDocumentSnapshot {
  readonly items: readonly Item[];
  readonly checks: readonly MeshHandle[];
  readonly meshGroups: readonly NamedGroup<MeshHandle>[];
  readonly multi: readonly MeshHandle[];
  /** The triangles chosen on a mesh, by the id of its item: what the edits of faces work on. */
  readonly selectedFaces: Readonly<Record<number, Uint32Array>>;
  /** The vertices that brushes and deformations leave where they are. */
  readonly sculptMask: SculptMask | null;
  /** Whether the mask is tinted on its mesh, while something that needs it is on. */
  readonly sculptMaskShown: boolean;
  /** Why there is no mask any more, if nobody took it away. */
  readonly sculptMaskNotice: string | null;
  readonly polylines: readonly Polyline[];
  readonly polylineSelection: readonly number[];
  /** Whether the collision panel compares the pair or the group. Saved with the settings. */
  readonly collisionMode: CollisionMode;
  readonly collision: CollisionPair;
  readonly group: GroupSetup;
  /** How a mesh answers another that is moved into it, unless the two or their group have a mode of their own. */
  readonly collisionRule: Readonly<CollisionRule>;
  /** The latest analysis of a mesh's defects, for the repair panel and the marks on the mesh. */
  readonly repairAnalysis: RepairAnalysis | null;
  readonly symmetry: SymmetryPlaneShown | null;
  readonly surfaceField: SurfaceFieldState;
  readonly surfaceFieldValues: SurfaceFieldOverlayData | null;
  readonly activeField: ActiveSurfaceFieldRef;
  readonly lastFieldSummary: FieldSummary | null;
  readonly metrology: DocumentMetrologyState;
  readonly boolPair: BoolPair;
  readonly alignPair: AlignPair;
  readonly ruler: Ruler | null;
  readonly inspectSection: InspectSection | null;
  readonly clipBox: ClipBox | null;
  /** The legend of the inspect map that shows, for the bar beside the viewport. */
  readonly activeColorbar: ActiveColorbarLegend | null;
}
