// Segment & Cut (#294): cuts a mesh in two along a line drawn over it, or into
// parts around seeds put on it. The two ways are its sub-tools, and take the
// clicks. Here is what they share: the mesh.
import type { MeshHandle } from "fast-mesh-wasm";
import type { Item } from "../../../editor-core/document/types";
import type { Editor } from "../../../editor-core/editor";
import { EditorTool, watch } from "../../../editor-core/editor-tool";
import type { SubToolOf } from "../../../editor-core/tool-catalog";
import { LineCutTool } from "./line-cut-tool";
import { SeedSplitTool } from "./seed-split-tool";

export type SegmentCutMode = SubToolOf<"segmentCut">;

export interface SegmentCutState {
  /** The way of cutting the panel shows. It stays while its clicks are paused. */
  readonly mode: SegmentCutMode;
  /** The mesh to cut, which the marks of both ways are for. */
  readonly mesh: MeshHandle | null;
}

export class SegmentCutTool extends EditorTool<SegmentCutState> {
  readonly id = "segmentCut";
  readonly line = new LineCutTool(this);
  readonly seeds = new SeedSplitTool(this);
  override readonly subTools = [this.line, this.seeds];

  constructor(editor: Editor) {
    super(editor, { mode: "line", mesh: null });
  }

  /** The mesh to cut. */
  get item(): Item | null {
    const { mesh } = this.getSnapshot();
    return mesh === null ? null : (this.editor.document.itemOf(mesh) ?? null);
  }

  /** Takes clicks from the start, if there is a mesh to click on. */
  override initialSubTool(): SegmentCutMode | null {
    return this.workItem === null ? null : this.getSnapshot().mode;
  }

  override onOpen(signal: AbortSignal): void {
    super.onOpen(signal);
    const { document, store, toolbox } = this.editor;
    this.subTools.forEach((way) => way.clearReport());
    this.#takeMesh();
    watch(signal, [store, document], () => {
      if (this.#takeMesh()) {
        toolbox.open("segmentCut", this.initialSubTool());
      }
    });
    this.seeds.refresh();
  }

  override forget(mesh: MeshHandle): void {
    if (mesh === this.getSnapshot().mesh) {
      this.#startOver(null);
    }
  }

  /** The panel shows this way of cutting. */
  show(mode: SegmentCutMode): void {
    this.patch({ mode });
    this.seeds.refresh();
  }

  /** Turns to the mesh the panels are about. Says whether that is another one now. */
  #takeMesh(): boolean {
    const mesh = this.workItem?.mesh ?? null;
    if (mesh === this.getSnapshot().mesh) {
      return false;
    }
    this.#startOver(mesh);
    return true;
  }

  /** The marks are on the mesh before. */
  #startOver(mesh: MeshHandle | null): void {
    this.patch({ mesh });
    this.line.clear();
    this.seeds.clear();
  }
}
