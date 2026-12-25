// What the drain hole and the stamp have in common: each goes where a surface is
// clicked, and shows under the pointer how it would stand there.
import type { MeshHandle, RayHit } from "fast-mesh-wasm";
import type { ToolInput } from "fast-mesh-wasm/editor";
import type { Item } from "../../../editor-core/document/types";
import type { Editor } from "../../../editor-core/editor";
import { LiveValue } from "../../../editor-core/live-value";
import { type PickOptions, ShowcaseTool } from "../../../editor-core/showcase-tool";
import { computeHitPointAndWorldNormal, type SurfacePoint } from "../ux/surface-orientation";

export interface SurfaceSpot extends SurfacePoint {
  readonly mesh: MeshHandle;
}

/** What makes one of these tools its own. */
export interface SurfaceClick {
  readonly id: string;
  readonly hint: string;
  /**
   * What a click on `item` does. `at` says where, and which way the surface
   * faces; ask it in the command's run, when the mesh is where it will be.
   */
  readonly press: (item: Item, at: () => SurfacePoint) => void;
  /** Whether a mesh is looked past, as locked and hidden ones are. */
  readonly skips?: (mesh: MeshHandle) => boolean;
}

export class SurfaceClickTool extends ShowcaseTool {
  readonly id: string;
  override readonly viewport = { takesClicks: true, hidesGizmo: true, crosshair: true, gizmoKeysLeave: true };
  override readonly input: ToolInput = {
    onPointer: (sample) => {
      this.hover(sample, (hit) => this.spot.set(this.#spotAt(hit)), this.#surfaces);
      return "pass";
    },
    onTap: (sample) => this.pick(sample, (hit) => this.#press(hit), this.#surfaces),
  };
  /** The surface under the pointer. */
  readonly spot = new LiveValue<SurfaceSpot | null>(null);
  readonly #click: SurfaceClick;
  readonly #surfaces: PickOptions = {
    accept: (mesh) => {
      const item = this.editor.document.itemOf(mesh);
      return item !== undefined && !item.locked && this.#click.skips?.(mesh) !== true;
    },
  };

  constructor(editor: Editor, click: SurfaceClick) {
    super(editor, {});
    this.#click = click;
    this.id = click.id;
  }

  override onClose(): void {
    this.spot.set(null);
  }

  override forget(mesh: MeshHandle): void {
    if (this.spot.get()?.mesh === mesh) {
      this.spot.set(null);
    }
  }

  override hint(): string {
    return this.#click.hint;
  }

  #spotAt(hit: RayHit | null): SurfaceSpot | null {
    const at = hit === null ? null : computeHitPointAndWorldNormal(this.scene, hit);
    return hit === null || at === null ? null : { mesh: hit.mesh, ...at };
  }

  #press(hit: RayHit | null): void {
    const item = hit === null ? undefined : this.editor.document.itemOf(hit.mesh);
    if (item === undefined) {
      return;
    }
    this.#click.press(item, () => {
      const at = this.#spotAt(hit);
      if (at === null) {
        throw new Error("The surface is no longer there.");
      }
      return at;
    });
  }
}
