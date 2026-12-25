// Segment & Cut (#294): cuts a mesh in two along a line drawn over it, or into
// parts around seeds put on it. The two ways are its sub-tools, and take the
// clicks. Here is what they share: the mesh, the report, and that a cut is one edit.
import type { MeshHandle } from "fast-mesh-wasm";
import type { Item } from "../../../editor-core/document/types";
import type { Editor } from "../../../editor-core/editor";
import { ShowcaseTool, watch } from "../../../editor-core/showcase-tool";
import type { SubToolOf } from "../../../editor-core/tool-catalog";
import { LineCutTool } from "./line-cut-tool";
import { SeedSplitTool } from "./seed-split-tool";

export type SegmentCutMode = SubToolOf<"segmentCut">;

export interface SegmentCutState {
  /** The way of cutting the panel shows. It stays while its clicks are paused. */
  readonly mode: SegmentCutMode;
  /** The mesh to cut, which the marks of both ways are for. */
  readonly mesh: MeshHandle | null;
  /** How the last cut went. */
  readonly report: { readonly text: string; readonly error: boolean } | null;
}

export interface CutStep {
  readonly label: string;
  /** What the report starts with when it fails. */
  readonly failed: string;
  /** Whether the mesh stays as it is, next to what is cut out of it. */
  readonly keepsMesh?: boolean;
}

export class SegmentCutTool extends ShowcaseTool<SegmentCutState> {
  readonly id = "segmentCut";
  readonly line = new LineCutTool(this);
  readonly seeds = new SeedSplitTool(this);
  override readonly subTools = [this.line, this.seeds];

  constructor(editor: Editor) {
    super(editor, { mode: "line", mesh: null, report: null });
  }

  /** Takes clicks from the start, if there is a mesh to click on. */
  override initialSubTool(): SegmentCutMode | null {
    return this.workItem === null ? null : this.getSnapshot().mode;
  }

  override onOpen(signal: AbortSignal): void {
    super.onOpen(signal);
    const { document, store, toolbox } = this.editor;
    this.patch({ report: null });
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

  /** Runs a cut as one edit. `undefined` if it failed, and the report says why, or if it could not start. */
  async cut<T>({ label, failed, keepsMesh = false }: CutStep, run: (item: Item) => Promise<T>): Promise<T | undefined> {
    const { document, runner } = this.editor;
    const { mesh } = this.getSnapshot();
    const item = mesh === null ? undefined : document.itemOf(mesh);
    if (item === undefined) {
      return undefined;
    }
    const onError = (err: unknown) => this.fail(failed, err);
    const changes = keepsMesh ? [] : [item.mesh];
    return runner.run({ label, detail: item.name, changes, onError }, () => {
      this.patch({ report: null });
      return run(document.itemOf(item.mesh) ?? item);
    });
  }

  /** Reports a cut that is done. */
  succeed(text: string, more = ""): void {
    this.patch({ report: { text: text + more, error: false } });
    this.editor.view.showToast(`${text} (Ctrl+Z to undo)`, "success");
  }

  fail(what: string, err: unknown): void {
    this.patch({ report: { text: `${what}: ${err instanceof Error ? err.message : String(err)}`, error: true } });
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
