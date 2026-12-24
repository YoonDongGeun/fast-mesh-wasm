// Clicks on the selected mesh, whatever is in front of it. They end when
// another mesh is selected; what was clicked is kept until then.
import type { MeshHandle, RayHit } from "fast-mesh-wasm";
import type { ToolInput } from "fast-mesh-wasm/editor";
import { follow, ShowcaseTool } from "../../../editor-core/showcase-tool";

export abstract class SelectedMeshClicks<
  TState extends { readonly mesh: MeshHandle | null },
> extends ShowcaseTool<TState> {
  override readonly viewport = { takesClicks: true, hidesGizmo: true, crosshair: true };
  override readonly input: ToolInput = {
    onTap: (sample) =>
      this.pick(
        sample,
        (hit) => {
          if (hit !== null) {
            // What was done to the mesh before the click lets go of older points, not of this one.
            this.editor.store.commitFrame();
            return this.land(hit);
          }
        },
        { accept: (mesh) => mesh === this.editor.selectedMesh },
      ),
  };

  protected abstract land(hit: RayHit): void | Promise<void>;

  /** Lets go of all that was clicked, and of what came of it. */
  abstract clear(): void;

  override onOpen(signal: AbortSignal): void {
    super.onOpen(signal);
    const { editor } = this;
    const mesh = editor.selectedMesh;
    follow(signal, [editor.store], () => {
      if (editor.selectedMesh !== mesh) {
        editor.toolbox.back();
      }
    });
  }

  override forget(mesh: MeshHandle): void {
    if (mesh === this.getSnapshot().mesh) {
      this.clear();
    }
  }
}
