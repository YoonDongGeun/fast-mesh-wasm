// Metrology on the selected mesh: distances along its surface and paths over
// it, each clicked by a sub-tool. What they hold is about the mesh as it was
// when it was clicked: it goes when the mesh changes, and with the selection.
import type { GeodesicMethod, MeshHandle } from "fast-mesh-wasm";
import type { CommandRunOptions } from "fast-mesh-wasm/editor";
import type { Item } from "../../../editor-core/document/types";
import type { Editor } from "../../../editor-core/editor";
import { ShowcaseTool, watch } from "../../../editor-core/showcase-tool";
import { surfacePicksChanged } from "../ux/surface-paths";
import { DistanceMapTool } from "./distance-map-tool";
import { SurfacePathTool } from "./surface-path-tool";

export class InspectMetrologyTool extends ShowcaseTool<{ readonly method: GeodesicMethod }> {
  readonly id = "inspectMetrology";
  readonly sources = new DistanceMapTool(this);
  readonly path = new SurfacePathTool(this);
  override readonly subTools = [this.sources, this.path];
  #watching = false;
  /** The mesh changes because it is cut along the path. */
  #cutting = false;

  constructor(editor: Editor) {
    super(editor, { method: "dijkstra" });
  }

  override initialSubTool(last: string | null): string | null {
    return this.editor.selectedMesh === null ? null : last;
  }

  override onOpen(signal: AbortSignal): void {
    super.onOpen(signal);
    const { editor } = this;
    if (!this.#watching) {
      this.#watching = true;
      editor.onDispose(
        this.scene.onChanges((changes) => {
          for (const clicks of this.subTools) {
            const { mesh } = clicks.getSnapshot();
            if (mesh !== null && !this.#cutting && surfacePicksChanged(changes, mesh)) {
              clicks.clear();
            }
          }
        }),
      );
    }
    this.#keepFor(editor.selectedMesh);
    watch(signal, [editor.store], () => this.#keepFor(editor.selectedMesh));
  }

  override onClose(): void {
    this.sources.cancel();
    this.path.cancelTracing();
    // What the engine keeps of a mesh to answer the next question faster.
    void (async () => this.scene.inspect?.releaseGeodesics?.())().catch(() => undefined);
  }

  /** How the engine finds distances and ways. */
  setMethod(method: GeodesicMethod): void {
    if (method !== this.getSnapshot().method) {
      this.patch({ method });
      this.sources.show();
    }
  }

  /**
   * Cuts the mesh along the path, as one edit. That uses up all that was
   * clicked; if it fails, the mesh is as it was, and so is what was clicked.
   */
  async cut(
    { mesh, name }: Item,
    step: Pick<CommandRunOptions, "label" | "onError">,
    run: () => Promise<string>,
  ): Promise<string | undefined> {
    const { runner, store } = this.editor;
    let began = false;
    const done = await runner.run({ ...step, detail: name, changes: [mesh] }, () => {
      store.commitFrame(); // What was done to the mesh before is not the cut's.
      began = this.#cutting = true;
      return run();
    });
    if (began && done === undefined) {
      // What takes a failed cut back is.
      await store.settleStep();
      if (!runner.disposed) {
        store.commitFrame();
      }
    }
    if (began) {
      this.#cutting = false;
    }
    if (done !== undefined) {
      for (const clicks of this.subTools) {
        clicks.clear();
      }
    }
    return done;
  }

  #keepFor(selected: MeshHandle | null): void {
    for (const clicks of this.subTools) {
      const { mesh } = clicks.getSnapshot();
      if (mesh !== null && mesh !== selected) {
        clicks.clear();
      }
    }
  }
}
