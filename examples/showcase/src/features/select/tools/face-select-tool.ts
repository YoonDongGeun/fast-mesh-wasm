// The Face Selection tool (#233): its sub-tools are the ways of picking faces
// with the pointer. What is picked is in the document, where the panel, the bar
// over the viewport and other tools find it.
import type { AdjacencyKind, MeshHandle } from "fast-mesh-wasm";
import { selectedFacesOf } from "../../../editor-core/document/selected-faces";
import type { Item } from "../../../editor-core/document/types";
import type { Editor } from "../../../editor-core/editor";
import { LiveValue } from "../../../editor-core/live-value";
import { type PickOptions, ShowcaseTool } from "../../../editor-core/showcase-tool";
import { type CombineMode, combineFaceSelection, EMPTY_U32 } from "../../../shared/domain/face-sets";
import { resolveActiveSelectItem } from "../ux/face-selection-ops";
import type { Marquee } from "../ux/screen-select";
import { FaceBrushTool } from "./face-brush-tool";
import { MarqueeTool } from "./marquee-tool";
import { CreaseTool, ShellTool } from "./region-tools";

export interface FaceSelectState {
  /** What the faces that are picked do to those already selected. */
  readonly combineMode: CombineMode;
  /** The box and the lasso leave out what is behind something else. */
  readonly visibleOnly: boolean;
  /** Faces turned away from the viewer are not picked. */
  readonly backfaceCull: boolean;
  /** The most triangles of an island, or of a hole in the selection. */
  readonly islandMaxFaces: number;
  /** What makes two faces neighbours. */
  readonly adjacency: AdjacencyKind;
}

export class FaceSelectTool extends ShowcaseTool<FaceSelectState> {
  readonly id = "faceSelect";
  readonly brush = new FaceBrushTool(this);
  readonly crease = new CreaseTool(this);
  override readonly subTools = [
    new MarqueeTool(this, "lasso"),
    new MarqueeTool(this, "box"),
    this.brush,
    this.crease,
    new ShellTool(this),
  ];
  /** The outline being dragged. */
  readonly marquee = new LiveValue<Marquee | null>(null);

  constructor(editor: Editor) {
    super(editor, {
      combineMode: "replace",
      visibleOnly: true,
      backfaceCull: true,
      islandMaxFaces: 24,
      adjacency: "edge",
    });
  }

  set(patch: Partial<FaceSelectState>): void {
    this.patch(patch);
  }

  /** The mesh that the box, the lasso and the panel are about. */
  get item(): Item | null {
    return resolveActiveSelectItem(this.editor.document, this.editor.store);
  }

  /** The sides on which a click finds a face. */
  get sides(): PickOptions {
    return { cull: this.getSnapshot().backfaceCull ? "back" : "none" };
  }

  /**
   * Combines faces that were picked on a mesh with those selected, or with
   * `before`, and returns what is selected now.
   */
  take(mesh: MeshHandle, faces: Uint32Array, before?: Uint32Array): Uint32Array {
    const item = this.editor.document.itemOf(mesh);
    if (item === undefined) {
      return EMPTY_U32;
    }
    const { combineMode } = this.getSnapshot();
    const next = combineFaceSelection(before ?? selectedFacesOf(this.editor, item), faces, combineMode);
    this.put(mesh, next);
    return next;
  }

  /** The same on a mesh found under the pointer, which becomes the selected one. */
  takeFrom(mesh: MeshHandle, faces: Uint32Array, before?: Uint32Array): void {
    this.take(mesh, faces, before);
    if (this.editor.selectedMesh !== mesh) {
      this.editor.select(mesh);
    }
  }

  /** Selects these faces of a mesh, and no others of it. */
  put(mesh: MeshHandle, faces: Uint32Array): void {
    const { document } = this.editor;
    const item = document.itemOf(mesh);
    if (item !== undefined) {
      document.setSelectedFaces(item.id, faces);
    }
  }
}
