// What the selected faces of a mesh can be turned into, for the select panel
// and the viewport's selection bar. Each is one command of `editor.runner`, so
// one undo step with its own name; `undefined` comes back when it failed (the
// runner says so) or when another command runs.
import type { MeshHandle } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { Editor } from "../../../editor-core";
import type { Item } from "../../../editor-core/document/types";
import { runExtrudeFaces } from "../../../engine/workbench-ops";
import { writeMeshFaceSelection } from "./face-selection-ops";
import { EMPTY_U32 } from "./face-sets";

type RepairDomain = NonNullable<SceneStore["scene"]["repair"]>;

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
  body: (mesh: MeshHandle, repair: RepairDomain) => T | Promise<T>,
): Promise<T | undefined> {
  return editor.runner.run({ label, detail: item.name, ...(onError ? { onError } : {}) }, async () => {
    const { repair } = editor.store.scene;
    if (!repair) {
      throw new Error("Repair domain is unavailable on the current scene.");
    }
    const result = await body(item.mesh, repair);
    editor.store.commitFrame();
    return result;
  });
}

/** Copies the faces into a new mesh called `name`. */
export function extractFaces(target: FaceEditTarget, faces: Uint32Array, name: string): Promise<Item | undefined> {
  const { document, store } = target.editor;
  return runFaceEdit(target, "Extract Selected Faces", async (mesh, repair) =>
    document.adoptSceneMesh(store, await repair.extractSelectedFaces(mesh, faces), name),
  );
}

/** Moves the faces into a new mesh called `name`. */
export function detachFaces(target: FaceEditTarget, faces: Uint32Array, name: string) {
  const { document, store, toolState } = target.editor;
  return runFaceEdit(target, "Detach Selected Faces", async (mesh, repair) => {
    const { detached, removedTriangles } = await repair.splitSelectedFaces(mesh, faces);
    const item = document.adoptSceneMesh(store, detached, name);
    writeMeshFaceSelection(toolState, target.item.id, EMPTY_U32);
    return { item, removedTriangles };
  });
}

export function deleteFaces(target: FaceEditTarget, faces: Uint32Array) {
  return runFaceEdit(target, "Delete Selected Faces", async (mesh, repair) => {
    const result = await repair.deleteSelectedFaces(mesh, faces);
    writeMeshFaceSelection(target.editor.toolState, target.item.id, EMPTY_U32);
    return result;
  });
}

/** Pushes the faces out together by `distance`. */
export function extrudeFaces(target: FaceEditTarget, faces: Uint32Array, distance: number) {
  const { store, toolState } = target.editor;
  return runFaceEdit(target, "Extrude Selected Faces", async (mesh) => {
    const options = { distance, direction: "region" } as const;
    const result = await runExtrudeFaces({ store, mesh, triangles: faces, options });
    writeMeshFaceSelection(toolState, target.item.id, EMPTY_U32);
    return result;
  });
}

/** Fills the holes of the whole mesh that have at most `maxEdges` edges. */
export function fillMeshHoles(target: FaceEditTarget, maxEdges: number) {
  return runFaceEdit(target, "Fill Holes", (mesh, repair) => repair.fillHoles(mesh, { maxEdges }));
}
