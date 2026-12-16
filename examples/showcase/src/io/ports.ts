// Narrow structural ports decoupling `io/{loader,project}.ts` from `app/state/app-state.ts`.
import type { MeshHandle } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { Polyline } from "../shared/domain/polyline";
import type { Vec3 } from "../shared/domain/vec3";
import type { DiagnosticShadingMode } from "../shared/domain/view-types";
import type { ImportScale, LengthUnit } from "../shared/ux/units";
import type { LoadedMesh } from "./protocol";

/** Structural item metadata contract satisfied by `app/state/types.ts` `Item`. */
export interface IoItemPort {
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

export type IoJobPhase = "reading" | "parsing" | "decimating" | "adding" | "done" | "error";

export interface IoJobPort {
  readonly id: number;
  readonly name: string;
  readonly phase: IoJobPhase;
  readonly message?: string;
  readonly progress?: number;
  readonly summary?: string;
}

/** Minimal `AppState` port consumed by `io/loader.ts`. */
export interface LoaderAppPort {
  subscribe(listener: () => void): () => void;
  parkedVolumes(): string[];
  getSnapshot(): {
    readonly items: readonly IoItemPort[];
    readonly importScale: ImportScale;
    readonly decimateOnLoad: boolean;
    readonly jobs: readonly { readonly id: number; readonly progress?: number }[];
  };
  setJob(job: IoJobPort): void;
  dropJob(id: number): void;
  addMesh(store: SceneStore, loaded: LoadedMesh, options?: { undoable?: boolean }): IoItemPort;
  removeMesh(store: SceneStore, item: IoItemPort, options?: { undoable?: boolean }): void;
}

/** Minimal `AppState` port consumed by `io/project.ts`. */
export interface ProjectAppPort {
  getSnapshot(): {
    readonly items: readonly IoItemPort[];
    readonly wireframe: boolean;
    readonly edgeSoftness: number;
    readonly units: LengthUnit;
    readonly polylines: readonly Polyline[];
  };
  addMesh(store: SceneStore, loaded: LoadedMesh, options?: { undoable?: boolean }): IoItemPort;
  removeMesh(store: SceneStore, item: IoItemPort, options?: { undoable?: boolean }): void;
  setItemColor(mesh: MeshHandle, color: number): void;
  setMulti(multi: readonly MeshHandle[]): void;
  setWireframe(on: boolean): void;
  setEdgeSoftness(width: number): void;
  setProjectUnits(units: LengthUnit | undefined): void;
  resetPolylines(polylines: readonly Polyline[]): void;
  newPolylineId(): number;
}
