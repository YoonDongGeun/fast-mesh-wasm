// What the select panel does with the selected faces (#233): it changes which
// they are (grow, invert, …) or makes something of them (extract, delete, …,
// from `./face-edits`). One at a time, by `editor.runner`, and each tells what
// came of it.
import type { MeshHandle, Scene } from "fast-mesh-wasm";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { useState } from "react";
import { selectedFacesOf } from "../../../editor-core/document/selected-faces";
import type { Item } from "../../../editor-core/document/types";
import { useEditor, useTool } from "../../../editor-core/react";
import { EMPTY_U32, invertFaceSelection } from "../../../shared/domain/face-sets";
import { FaceSelectTool } from "../tools/face-select-tool";
import { deleteFaces, detachFaces, extractFaces, type FaceEditTarget, fillMeshHoles } from "./face-edits";

type Repair = (Scene | WorkerScene)["repair"];
type Faces = Uint32Array | Promise<Uint32Array>;

/** What the last action came to. */
export interface ActionReport {
  readonly text: string;
  readonly error: boolean;
}

/** `item` is the mesh the panel is about. */
export function useFaceSelectionActions(item: Item | null) {
  const editor = useEditor();
  const { store } = editor;
  const tool = useTool(FaceSelectTool);
  const [report, setReport] = useState<ActionReport | null>(null);
  const { repair } = store.scene as Scene | WorkerScene;

  const say = (text: string) => setReport({ text, error: false });
  const sayWhyNot = (label: string) => (err: unknown) =>
    setReport({ text: `${label} failed: ${err instanceof Error ? err.message : String(err)}`, error: true });

  /** Runs what changes the selection, not the mesh. `action` returns what came of it. */
  const run = (label: string, action: (item: Item) => string | Promise<string>) => {
    if (item !== null) {
      void editor.runner.run({ label, recordHistory: false, onError: sayWhyNot(label) }, async () =>
        say(await action(item)),
      );
    }
  };

  /** Replaces the selected faces by what `change` makes of them. */
  const modify = (
    label: string,
    change: (repair: Repair, mesh: MeshHandle, faces: Uint32Array) => Faces,
    line: (count: number) => string,
  ) =>
    run(label, async (item) => {
      const next = await change(repair, item.mesh, selectedFacesOf(editor, item));
      tool.put(item.mesh, next);
      return line(next.length);
    });

  /** Runs one of the edits of the mesh. `line` says what it did. */
  const edit = async <T,>(
    label: string,
    change: (target: FaceEditTarget) => Promise<T | undefined>,
    line: (result: T) => string,
  ) => {
    const result = item === null ? undefined : await change({ editor, item, onError: sayWhyNot(label) });
    if (result !== undefined) {
      say(line(result));
    }
  };

  return {
    report,
    run,

    clear: () => {
      if (item !== null) {
        tool.put(item.mesh, EMPTY_U32);
        say("Cleared selection.");
      }
    },
    invert: () =>
      modify(
        "Invert",
        (_, mesh, faces) => invertFaceSelection(store.scene.views(mesh).indices(), faces),
        (count) => `Inverted selection (${count} faces).`,
      ),
    grow: () =>
      modify(
        "Grow",
        (repair, mesh, faces) => repair.growFaceSelection(mesh, faces, 1, tool.getSnapshot().adjacency),
        (count) => `Grew selection to ${count} faces.`,
      ),
    shrink: () =>
      modify(
        "Shrink",
        (repair, mesh, faces) => repair.shrinkFaceSelection(mesh, faces, 1, tool.getSnapshot().adjacency),
        (count) => `Shrank selection to ${count} faces.`,
      ),
    fillSelectionHoles: () =>
      modify(
        "Fill selection holes",
        (repair, mesh, faces) => repair.fillSelectionHoles(mesh, faces, tool.getSnapshot().islandMaxFaces),
        (count) => `Filled selection holes (${count} faces).`,
      ),
    smoothBoundary: () =>
      modify(
        "Smooth boundary",
        (repair, mesh, faces) => repair.smoothSelectionBoundary(mesh, faces, 1),
        (count) => `Smoothed boundary (${count} faces).`,
      ),
    selectIslands: () =>
      run("Small islands", async ({ mesh }) => {
        const found = await repair.selectSmallFaceIslands(mesh, tool.getSnapshot().islandMaxFaces);
        return `Matched ${found.length} island faces (${tool.take(mesh, found).length} total).`;
      }),

    toMask: () =>
      run("Selection to mask", async (item) => {
        const faces = selectedFacesOf(editor, item);
        const weights = await repair.faceSelectionToVertexMask(item.mesh, faces);
        const vertices: number[] = [];
        weights.forEach((weight, vertex) => {
          if (weight >= 0.5) {
            vertices.push(vertex);
          }
        });
        editor.document.setSculptMask({ mesh: item.mesh, vertices: Uint32Array.from(vertices), slots: weights.length });
        return `Converted ${faces.length} faces to ${vertices.length} masked vertices.`;
      }),
    fromMask: () =>
      run("Mask to selection", async ({ mesh }) => {
        const weights = new Float32Array(store.scene.views(mesh).positions().length / 3);
        for (const vertex of editor.document.getSnapshot().sculptMask?.vertices ?? []) {
          weights[vertex] = 1;
        }
        const faces = await repair.vertexMaskToFaceSelection(mesh, weights, 0.5, true);
        tool.take(mesh, faces);
        return `Loaded ${faces.length} faces from sculpt mask.`;
      }),

    extract: () =>
      edit(
        "Extract faces",
        (target) => extractFaces(target, `${target.item.name} (Extract)`),
        ({ item, triangles }) => `Extracted ${triangles} faces as "${item.name}".`,
      ),
    split: () =>
      edit(
        "Split faces",
        (target) => detachFaces(target, `${target.item.name} (Split)`),
        ({ item, triangles }) => `Split ${triangles} faces into "${item.name}".`,
      ),
    deleteFaces: () =>
      edit("Delete faces", deleteFaces, ({ triangles, vertices }) => `Deleted ${triangles} faces (${vertices} vertices).`),
    fillMeshHoles: () =>
      edit(
        "Fill holes",
        (target) => fillMeshHoles(target, Math.max(1024, tool.getSnapshot().islandMaxFaces)),
        ({ filled, skipped, failed }) => {
          const left = skipped.length + failed.length;
          return `Filled ${filled.length} mesh hole(s)${left > 0 ? ` (${left} skipped/failed)` : ""}.`;
        },
      ),
  };
}
