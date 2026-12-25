// Drags the control points of the cage (FFD): the mesh bends with them.
import type { PointerRay, PointerSample, ToolInput } from "fast-mesh-wasm/editor";
import { meshState } from "fast-mesh-wasm/store";
import { Matrix4, Ray, Vector3 } from "three";
import { type Drag, dragInput } from "../../../editor-core/drag-input";
import { ShowcaseTool } from "../../../editor-core/showcase-tool";
import { controlPointRadius } from "../ux/deform-gizmos";
import { applyDisplacementToLattice, computeLatticeControlPoints, resetLatticeOffsets } from "../ux/ffd-lattice";
import type { DeformTool } from "./deform-tool";

export interface CageState {
  /** The control point that the pointer is over, or holds. */
  readonly point: number | null;
}

export class CageTool extends ShowcaseTool<CageState> {
  readonly id = "ffdCage";
  override readonly viewport = { takesClicks: true, hidesGizmo: true, gizmoKeysLeave: true };
  readonly #drag = dragInput((press) => this.#grab(press));
  override readonly input: ToolInput = {
    ...this.#drag,
    onPointer: (sample, ctx) => {
      if (!ctx.isCaptured) {
        this.#hover(sample);
      }
      return this.#drag.onPointer?.(sample, ctx);
    },
  };

  constructor(private readonly deform: DeformTool) {
    super(deform.editor, { point: null });
  }

  override onClose(): void {
    this.patch({ point: null });
  }

  override hint(): string {
    return this.#cage() === null
      ? "Press Build Lattice to put a cage around the mesh · Esc stops"
      : "Drag a ball of the cage to bend the mesh · Esc stops";
  }

  /** The cage that is there to be taken hold of. */
  #cage() {
    const item = this.workItem;
    if (item === null || !meshState(this.editor.store.getSnapshot(), item.mesh).desired.visible) {
      return null;
    }
    const rig = this.deform.rigOf(item.mesh);
    return rig.lattice === null ? null : { item, rig, lattice: rig.lattice };
  }

  /** The first ball in the way of a ray, and where it is in the world. */
  #ballAt(ray: PointerRay): { point: number; at: Vector3 } | null {
    const cage = this.#cage();
    if (cage === null) {
      return null;
    }
    const toWorld = new Matrix4().fromArray(this.scene.matrix4(cage.item.mesh));
    const local = new Ray(new Vector3(...ray.origin), new Vector3(...ray.direction)).applyMatrix4(
      toWorld.clone().invert(),
    );
    const radius = controlPointRadius(cage.lattice);
    let first = null;
    let nearest = Infinity;
    for (const [point, position] of computeLatticeControlPoints(cage.lattice).entries()) {
      const at = new Vector3(...position);
      const along = at.clone().sub(local.origin).dot(local.direction);
      if (along >= 0 && along < nearest && local.distanceToPoint(at) <= radius) {
        nearest = along;
        first = { point, at };
      }
    }
    first?.at.applyMatrix4(toWorld);
    return first;
  }

  #hover(sample: PointerSample): void {
    const ray = sample.phase === "move" && (sample.buttons ?? 0) === 0 ? (sample.ray?.() ?? null) : null;
    const point = ray === null ? null : (this.#ballAt(ray)?.point ?? null);
    if (point !== this.getSnapshot().point) {
      this.patch({ point });
    }
  }

  #grab(press: PointerSample): Drag | null {
    const ray = press.ray?.() ?? null;
    const ball = ray === null ? null : this.#ballAt(ray);
    const cage = this.#cage();
    if (ray === null || ball === null || cage === null) {
      return null;
    }
    const { point, at } = ball;
    const { item, rig, lattice } = cage;
    const drag = this.deform.drag({
      label: "FFD Drag",
      item,
      ray,
      at: at.toArray(),
      show: (by) => ({ rig: { ...rig, lattice: applyDisplacementToLattice(lattice, point, by) } }),
      solve: (by, protect) =>
        this.scene.deform.applyFfd(item.mesh, {
          // The mesh is as the cage was already: only what this drag adds to it.
          lattice: applyDisplacementToLattice(resetLatticeOffsets(lattice), point, by),
          outsideMode: this.deform.getSnapshot().ffd.outsideMode,
          protect,
        }),
    });
    if (drag !== null) {
      this.patch({ point });
    }
    return drag;
  }
}
