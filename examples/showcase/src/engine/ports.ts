// Narrow structural ports decoupling `engine/ops/*` from `editor-core`.
import type { MeshHandle } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { LoadedMesh } from "../io/protocol";
import type { SelectionStatePort } from "../shared/domain/selection";
import type { Vec3 } from "../shared/domain/vec3";
import type {
  DiagnosticShadingMode,
  SurfaceFieldOverlayData,
  SurfaceFieldState,
} from "../shared/domain/view-types";
import type { ImportScale } from "../shared/ux/units";

/** Structural item metadata contract satisfied by `editor-core/state/types.ts` `Item`. */
export interface MeshItemPort {
  readonly id: number;
  readonly mesh: MeshHandle;
  readonly name: string;
  readonly color: number;
  readonly triangles: number;
  readonly center: Vec3;
  readonly radius: number;
  readonly volumeId: string | null;
  readonly preset: string | null;
  readonly importScale: ImportScale;
  readonly locked: boolean;
  readonly shadingOverride: DiagnosticShadingMode | null;
}

/** Minimal `EditorDocument` mesh lifecycle + selection port consumed by `engine/ops/*`. */
export interface MeshRegistrationPort extends SelectionStatePort {
  addMesh(store: SceneStore, loaded: LoadedMesh, options?: { undoable?: boolean }): MeshItemPort;
  removeMesh(store: SceneStore, item: MeshItemPort, options?: { undoable?: boolean }): void;
  listMesh(mesh: MeshHandle, meta: Pick<MeshItemPort, "name" | "triangles" | "center" | "radius">): MeshItemPort;
  adoptSceneMesh(store: SceneStore, mesh: MeshHandle, name: string): MeshItemPort;
  syncMeshes(store: SceneStore): void;
}

/** Minimal `EditorDocument` surface-field overlay port consumed by `engine/ops/surface-field-ops.ts`. */
export interface SurfaceFieldPort {
  setSurfaceField(patch: Partial<SurfaceFieldState>): void;
  setSurfaceFieldValues(values: SurfaceFieldOverlayData | null): void;
}
