// Clicks a point of the mesh to have it hold still when the rest is deformed;
// another click lets it go. A drag turns the camera.
import type { ToolInput } from "fast-mesh-wasm/editor";
import { ShowcaseTool } from "../../../editor-core/showcase-tool";
import { nearestCorner } from "../../../engine/ops/surface-raycast";
import type { DeformTool } from "./deform-tool";

export class PinTool extends ShowcaseTool {
  override readonly viewport = { takesClicks: true, hidesGizmo: true, gizmoKeysLeave: true };
  override readonly input: ToolInput = {
    onTap: (sample) => {
      const mesh = this.workItem?.mesh;
      return this.pick(
        sample,
        (hit) => {
          if (hit !== null) {
            this.deform.toggleAnchor(hit.mesh, nearestCorner(this.scene, hit));
          }
        },
        { accept: (other) => other === mesh },
      );
    },
  };

  constructor(
    private readonly deform: DeformTool,
    readonly id: "arapPin" | "xpbdPin",
  ) {
    super(deform.editor, {});
  }

  override hint(): string {
    return "Click a point of the mesh to hold it still, again to let it go · Esc stops";
  }
}
