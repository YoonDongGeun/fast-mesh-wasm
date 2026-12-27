// What the drain hole and the stamp have in common: each goes where a surface is
// clicked, and shows under the pointer how it would stand there.
import type { MeshHandle, RayHit } from "fast-mesh-wasm";
import type { ToolInput } from "fast-mesh-wasm/editor";
import type { Item } from "../../../editor-core/document/types";
import type { Editor } from "../../../editor-core/editor";
import { LiveValue } from "../../../editor-core/live-value";
import { EditorTool, type PickOptions } from "../../../editor-core/editor-tool";
import { computeHitPointAndWorldNormal, type SurfacePoint } from "../ux/surface-orientation";

export interface SurfaceSpot extends SurfacePoint {
  readonly mesh: MeshHandle;
}

/** A mesh that was clicked. */
export interface SurfaceClick {
  readonly item: Item;
  /** Where, and which way the surface faces there. Ask it in the command's run, when the mesh is where it will be. */
  readonly at: () => SurfacePoint;
}

/** What makes one of these tools its own. */
export interface SurfaceClickOptions {
  readonly id: string;
  readonly hint: string;
  /** What a click does. */
  readonly press: (click: SurfaceClick) => void;
  /** Whether a mesh is looked past, as locked and hidden ones are. */
  readonly skips?: (mesh: MeshHandle) => boolean;
}

export class SurfaceClickTool extends EditorTool {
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
  readonly #options: SurfaceClickOptions;
  readonly #surfaces: PickOptions = {
    accept: (mesh) => {
      const item = this.editor.document.itemOf(mesh);
      return item !== undefined && !item.locked && this.#options.skips?.(mesh) !== true;
    },
  };

  constructor(editor: Editor, options: SurfaceClickOptions) {
    super(editor, {});
    this.#options = options;
    this.id = options.id;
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
    return this.#options.hint;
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
    const at = () => {
      const spot = this.#spotAt(hit);
      if (spot === null) {
        throw new Error("The surface is no longer there.");
      }
      return spot;
    };
    this.#options.press({ item, at });
  }
}
