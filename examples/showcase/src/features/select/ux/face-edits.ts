// What the selected faces of a mesh can be turned into, for the select panel
// and the viewport's selection bar. Each is one command of `editor.runner`, so
// one undo step with its own name; `undefined` comes back when it failed (the
// runner says so) or when another command runs.
import type { MeshHandle, Scene } from "fast-mesh-wasm";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import type { Editor } from "../../../editor-core";
import type { Item } from "../../../editor-core/document/types";
import { runExtrudeFaces } from "../../../engine/workbench-ops";
import { selectedFacesOf } from "./face-selection-ops";
import { EMPTY_U32 } from "./face-sets";

/** The mesh whose faces change. */
export interface FaceEditTarget {
  readonly editor: Editor;
  readonly item: Item;
  /** Told why it failed, besides the toast. */
  readonly onError?: (error: unknown) => void;
}

function runFaceEdit<T>(
  { editor, item, onError }: FaceEditTarget,
  label: string,
  body: (repair: (Scene | WorkerScene)["repair"], mesh: MeshHandle) => T | Promise<T>,
): Promise<T | undefined> {
  return editor.runner.run({ label, detail: item.name, ...(onError ? { onError } : {}) }, async () => {
    const result = await body((editor.store.scene as Scene | WorkerScene).repair, item.mesh);
    editor.store.commitFrame();
    return result;
  });
}

/** The selected faces as they are when it is the command's turn. */
function facesOf({ editor, item }: FaceEditTarget): Uint32Array {
  const faces = selectedFacesOf(editor, item);
  if (faces.length === 0) {
    throw new Error("The selected faces are no longer there.");
  }
  return faces;
}

const deselect = ({ editor, item }: FaceEditTarget) => editor.document.setSelectedFaces(item.id, EMPTY_U32);

/** Copies the selected faces into a new mesh called `name`. */
export function extractFaces(target: FaceEditTarget, name: string) {
  const { document, store } = target.editor;
  return runFaceEdit(target, "Extract Selected Faces", async (repair, mesh) => {
    const faces = facesOf(target);
    const item = document.adoptSceneMesh(store, await repair.extractSelectedFaces(mesh, faces), name);
    return { item, triangles: faces.length };
  });
}

/** Moves the selected faces into a new mesh called `name`. */
export function detachFaces(target: FaceEditTarget, name: string) {
  const { document, store } = target.editor;
  return runFaceEdit(target, "Detach Selected Faces", async (repair, mesh) => {
    const { detached, removedTriangles } = await repair.splitSelectedFaces(mesh, facesOf(target));
    const item = document.adoptSceneMesh(store, detached, name);
    deselect(target);
    return { item, triangles: removedTriangles };
  });
}

export function deleteFaces(target: FaceEditTarget) {
  return runFaceEdit(target, "Delete Selected Faces", async (repair, mesh) => {
    const { removedTriangles, removedVertices } = await repair.deleteSelectedFaces(mesh, facesOf(target));
    deselect(target);
    return { triangles: removedTriangles, vertices: removedVertices };
  });
}

/** Pushes the selected faces out together by `distance`. */
export function extrudeFaces(target: FaceEditTarget, distance: number) {
  const { store } = target.editor;
  return runFaceEdit(target, "Extrude Selected Faces", async (_, mesh) => {
    const triangles = facesOf(target);
    await runExtrudeFaces({ store, mesh, triangles, options: { distance, direction: "region" } });
    deselect(target);
    return { triangles: triangles.length };
  });
}

/** Fills the holes of the whole mesh that have at most `maxEdges` edges. */
export function fillMeshHoles(target: FaceEditTarget, maxEdges: number) {
  return runFaceEdit(target, "Fill Holes", (repair, mesh) => repair.fillHoles(mesh, { maxEdges }));
}
