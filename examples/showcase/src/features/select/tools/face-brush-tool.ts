// The selection brush: the faces of any mesh within a ball that is dragged over
// the surface. A stroke is combined with what was selected before it as a whole.
import type { MeshHandle } from "fast-mesh-wasm";
import type { PointerRay, PointerSample } from "fast-mesh-wasm/editor";
import { selectedFacesOf } from "../../../editor-core/document/selected-faces";
import { type Drag, dragInput } from "../../../editor-core/drag-input";
import { ShowcaseTool } from "../../../editor-core/showcase-tool";
import { combineFaceSelection, EMPTY_U32 } from "../../../shared/domain/face-sets";
import type { FaceSelectTool } from "./face-select-tool";

/** What a stroke has to do with one mesh. */
interface Painted {
  /** What was selected on it before. */
  readonly before: Uint32Array;
  /** The faces it went over. */
  faces: Uint32Array;
}

export class FaceBrushTool extends ShowcaseTool<{ readonly radius: number }> {
  readonly id = "brush";
  override readonly viewport = { takesClicks: true, hidesGizmo: true, crosshair: true, gizmoKeysLeave: true };
  override readonly input = dragInput((press) => (press.altKey ? null : this.#stroke(press)));

  constructor(private readonly faces: FaceSelectTool) {
    super(faces.editor, { radius: 0.25 });
  }

  setRadius(radius: number): void {
    this.patch({ radius });
  }

  override hint(): string {
    return "Drag over the faces to select · Alt+drag to rotate · Esc stops";
  }

  #stroke(press: PointerSample): Drag {
    const meshes = new Map<MeshHandle, Painted>();
    let calledOff = false;

    const dab = async (ray: PointerRay | null) => {
      const hit = ray === null || calledOff ? null : await this.meets(ray, this.faces.sides);
      if (hit === null) {
        return;
      }
      const { mesh, point } = hit;
      const faces = await this.scene.repair.selectFacesInSphere(mesh, point, this.getSnapshot().radius);
      const item = this.editor.document.itemOf(mesh);
      if (item === undefined || calledOff) {
        return;
      }
      const painted = meshes.get(mesh) ?? { before: selectedFacesOf(this.editor, item), faces: EMPTY_U32 };
      painted.faces = combineFaceSelection(painted.faces, faces, "add");
      meshes.set(mesh, painted);
      this.faces.takeFrom(mesh, painted.faces, painted.before);
    };
    /** Where the pointer is, until the brush gets there; the places that it passed meanwhile are left out. */
    let next: PointerRay | null = null;
    const follow = (sample: PointerSample) => {
      const waits = next !== null;
      next = sample.ray?.() ?? next;
      if (!waits && next !== null) {
        this.inTurn(() => {
          const ray = next;
          next = null;
          return dab(ray);
        });
      }
    };

    const start = press.ray?.() ?? null;
    this.inTurn(() => dab(start));
    return {
      move: follow,
      drop: () => {},
      cancel: () => {
        calledOff = true;
        for (const [mesh, { before }] of meshes) {
          this.faces.put(mesh, before);
        }
      },
    };
  }
}
