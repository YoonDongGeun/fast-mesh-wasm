// Who hears the pointer when no tool takes it: first the 3D handles that are
// there whichever tool is open, then what the viewport does by itself. A tool's
// own input comes before both (see the SDK's `ToolBox`).
import { InputGroup, PointerRouter } from "fast-mesh-wasm/editor";

/** Priority-ordered 3D handle slots (highest precedence first). */
export const HANDLE_INPUT_SLOTS = [
  "sectionDrag",
  "sliceDrag",
] as const;

/** Priority-ordered default viewport scene slots (highest precedence first). */
export const SCENE_INPUT_SLOTS = [
  "selectionTap",
  "contextMenu",
  "hoverRay",
] as const;

export type HandleInputSlot = (typeof HANDLE_INPUT_SLOTS)[number];
export type SceneInputSlot = (typeof SCENE_INPUT_SLOTS)[number];

export class ShowcasePointerRouter extends PointerRouter {
  readonly handles = new InputGroup<HandleInputSlot>({
    id: "showcase-handles",
    layer: "handle",
    slots: HANDLE_INPUT_SLOTS,
  });
  readonly scene = new InputGroup<SceneInputSlot>({
    id: "showcase-scene",
    layer: "default",
    slots: SCENE_INPUT_SLOTS,
  });

  constructor() {
    super();
    this.handles.attach(this);
    this.scene.attach(this);
  }

  override dispose(): void {
    super.dispose();
    this.handles.dispose();
    this.scene.dispose();
  }
}
