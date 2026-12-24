// Headless document types for `EditorDocument` (single source of truth for
// scene items, groups, polylines, collision/boolean/align pairs, symmetry,
// surface field, and metrology overlays). Zero React, Three.js, or DOM imports.
import type {
  ContourSlice,
  FieldHandle,
  FittedPrimitiveReport,
  MeasureResult,
  MeshHandle,
  PackedPointCloud,
} from "fast-mesh-wasm";
import type { SymmetryPlaneShown } from "../../shared/domain/align-types";
import type { NamedGroup } from "../../shared/domain/groups";
import type { Polyline } from "../../shared/domain/polyline";
import type {
  CollisionPair,
  GroupSetup,
  Item,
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
  readonly polylines: readonly Polyline[];
  readonly polylineSelection: readonly number[];
  readonly collision: CollisionPair;
  readonly group: GroupSetup;
  readonly symmetry: SymmetryPlaneShown | null;
  readonly surfaceField: SurfaceFieldState;
  readonly surfaceFieldValues: SurfaceFieldOverlayData | null;
  readonly activeField: ActiveSurfaceFieldRef;
  readonly lastFieldSummary: FieldSummary | null;
  readonly metrology: DocumentMetrologyState;
  readonly boolPair: BoolPair;
  readonly alignPair: AlignPair;
}
