// The faces selected on a mesh, as the mesh is now: the document keeps what was
// selected, and an edit or an undo may have taken some of it away since.
import type { SceneStore } from "fast-mesh-wasm/store";
import { EMPTY_U32, sanitizeSelectedTriangles } from "../../shared/domain/face-sets";
import type { EditorDocument } from "./editor-document";
import type { Item } from "./types";

interface SelectionHost {
  readonly document: Pick<EditorDocument, "getSnapshot">;
  readonly store: Pick<SceneStore, "scene">;
}

/** The faces selected on a mesh, without those that are no longer there. */
export function selectedFacesOf(host: SelectionHost, item: Item): Uint32Array {
  const faces = host.document.getSnapshot().selectedFaces[item.id];
  return faces === undefined
    ? EMPTY_U32
    : sanitizeSelectedTriangles(host.store.scene.views(item.mesh).indices(), faces);
}

/** The faces for a command to change, which reads them when it is its turn. Throws if there are none by then. */
export function facesToChange(host: SelectionHost, item: Item): Uint32Array {
  const faces = selectedFacesOf(host, item);
  if (faces.length === 0) {
    throw new Error("The selected faces are no longer there.");
  }
  return faces;
}
