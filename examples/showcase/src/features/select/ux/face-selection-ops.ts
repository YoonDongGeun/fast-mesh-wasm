// Which mesh face selection is about when none is pointed at, and which of its
// faces are selected.
import type { MeshHandle } from "fast-mesh-wasm";
import { meshState, type SceneStore } from "fast-mesh-wasm/store";
import type { EditorDocument } from "../../../editor-core/document/editor-document";
import type { Item } from "../../../editor-core/document/types";
import type { Editor } from "../../../editor-core/editor";
import { EMPTY_U32, sanitizeSelectedTriangles } from "./face-sets";

export function isItemVisible(store: SceneStore, mesh: MeshHandle): boolean {
  return meshState(store.getSnapshot(), mesh).desired.visible;
}

/** The selected mesh, or else the first that shows. */
export function resolveActiveSelectItem(
  doc: Pick<EditorDocument, "getSnapshot" | "itemOf">,
  store: SceneStore,
): Item | null {
  const { selection } = store.getSnapshot();
  const { items } = doc.getSnapshot();
  const selected = selection === null ? undefined : doc.itemOf(selection);
  return selected ?? items.find((i) => isItemVisible(store, i.mesh)) ?? items[0] ?? null;
}

/** The faces selected on a mesh, without those that are no longer there. */
export function selectedFacesOf({ document, store }: Pick<Editor, "document" | "store">, item: Item): Uint32Array {
  const faces = document.getSnapshot().selectedFaces[item.id];
  return faces === undefined ? EMPTY_U32 : sanitizeSelectedTriangles(store.scene.views(item.mesh).indices(), faces);
}
