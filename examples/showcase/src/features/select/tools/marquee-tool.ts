// The box and the lasso: an outline dragged over the view selects the faces of
// one mesh within it. A click takes those around it.
import type { PointerSample, ViewportRect } from "fast-mesh-wasm/editor";
import type { Item } from "../../../editor-core/document/types";
import { type Drag, dragInput } from "../../../editor-core/drag-input";
import { ShowcaseTool } from "../../../editor-core/showcase-tool";
import {
  boxCorners,
  clientToLocalPixels,
  type Marquee,
  marqueeShape,
  type Pixel,
  screenSelectOptions,
} from "../ux/screen-select";
import type { FaceSelectTool } from "./face-select-tool";

/** The lasso takes a new point once the pointer has gone this far, in pixels. */
const LASSO_STEP_PX = 3;

function longer({ points }: Marquee, to: Pixel): readonly Pixel[] {
  const [x, y] = points[points.length - 1];
  return Math.hypot(to[0] - x, to[1] - y) < LASSO_STEP_PX ? points : [...points, to];
}

export class MarqueeTool extends ShowcaseTool {
  override readonly viewport = { takesClicks: true, hidesGizmo: true, crosshair: true, gizmoKeysLeave: true };
  override readonly input = dragInput((press) => this.#drag(press));

  constructor(
    private readonly faces: FaceSelectTool,
    readonly id: Marquee["kind"],
  ) {
    super(faces.editor, {});
  }

  override hint(): string {
    return this.id === "box"
      ? "Drag a box around the faces to select · Alt+drag to rotate · Esc stops"
      : "Draw around the faces to select · Alt+drag to rotate · Esc stops";
  }

  #drag(press: PointerSample): Drag | null {
    const { item, marquee } = this.faces;
    const { viewportRect: view } = press;
    if (press.altKey || view === undefined || item === null) {
      return null;
    }
    const at = (sample: PointerSample): Pixel => clientToLocalPixels(sample.clientX, sample.clientY, view);
    const start = at(press);
    let outline: Marquee = { kind: this.id, points: this.id === "box" ? boxCorners(start, start) : [start] };
    marquee.set(outline);
    return {
      move: (sample) => {
        outline = { kind: this.id, points: this.id === "box" ? boxCorners(start, at(sample)) : longer(outline, at(sample)) };
        marquee.set(outline);
      },
      drop: () => {
        marquee.set(null);
        this.#select(item, outline, view);
      },
      cancel: () => marquee.set(null),
    };
  }

  #select(item: Item, outline: Marquee, view: ViewportRect): void {
    const camera = this.editor.scene.camera.pose();
    if (camera === null) {
      return;
    }
    const shape = marqueeShape(outline, view);
    const options = screenSelectOptions(camera, this.faces.getSnapshot());
    this.ask(
      () => this.scene.repair.selectFacesScreen(item.mesh, shape, options),
      (faces) => void this.faces.take(item.mesh, faces),
    );
  }
}
