// Temporary Tasks 3-9 forwarding bridge -> editor-core/document/editor-document.
// Deleted in Task 10.
import type { MeshHandle } from "fast-mesh-wasm";
import type { NamedGroup } from "../../shared/domain/groups";
import type { Polyline } from "../../shared/domain/polyline";
import { EditorDocument } from "../../editor-core/document/editor-document";
import { useStoreSlice } from "./external-store";
import type { Item } from "../../editor-core/state/types";

export interface SceneStateSnapshot {
  readonly items: readonly Item[];
  readonly checks: readonly MeshHandle[];
  readonly meshGroups: readonly NamedGroup<MeshHandle>[];
  readonly multi: readonly MeshHandle[];
  readonly polylines: readonly Polyline[];
  readonly polylineSelection: readonly number[];
}

export function createInitialSceneState(): SceneStateSnapshot {
  return {
    items: [],
    checks: [],
    meshGroups: [],
    multi: [],
    polylines: [],
    polylineSelection: [],
  };
}

export { EditorDocument as SceneState };

export function useSceneState<T>(store: EditorDocument, select: (snap: SceneStateSnapshot) => T): T {
  return useStoreSlice(store, select);
}
