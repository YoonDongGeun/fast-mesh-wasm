// Pull the mesh at a point of its surface: to where that point should go while
// others hold still (ARAP), or with a force around it (Kelvinlet).
import type { RayHit } from "fast-mesh-wasm";
import type { PointerRay } from "fast-mesh-wasm/editor";
import type { Item } from "../../../editor-core/document/types";
import { type Drag, lateDragInput } from "../../../editor-core/drag-input";
import { ShowcaseTool } from "../../../editor-core/showcase-tool";
import { localHitPoint, nearestCorner } from "../../../engine/ops/surface-raycast";
import { withHandle } from "../ux/deform-rig";
import { arapOptions, buildKelvinletLoadFromDrag, kelvinletOptions } from "../ux/deform-solve";
import type { Vec3Tuple } from "../ux/ffd-lattice";
import type { DeformTool } from "./deform-tool";

const plus = (a: Readonly<Vec3Tuple>, b: Readonly<Vec3Tuple>): Vec3Tuple => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

abstract class SurfacePullTool extends ShowcaseTool {
  override readonly viewport = { takesClicks: true, hidesGizmo: true, gizmoKeysLeave: true };
  override readonly input = lateDragInput<RayHit>(
    (press, answer) => {
      const ray = press.ray?.() ?? null;
      const mesh = this.workItem?.mesh;
      if (ray === null) {
        answer(null);
      } else {
        this.ask(() => this.meets(ray, { accept: (other) => other === mesh }), answer);
      }
    },
    (hit, press) => {
      const item = this.editor.document.itemOf(hit.mesh);
      const ray = press.ray?.() ?? null;
      return item === undefined || ray === null ? null : this.grab(item, hit, ray);
    },
  );

  constructor(protected readonly deform: DeformTool) {
    super(deform.editor, {});
  }

  protected abstract grab(item: Item, hit: RayHit, ray: PointerRay): Drag | null;
}

export class ArapHandleTool extends SurfacePullTool {
  readonly id = "arapHandle";

  override hint(): string {
    return "Drag a point of the mesh to where it should go · Esc stops";
  }

  protected override grab(item: Item, hit: RayHit, ray: PointerRay): Drag | null {
    const { mesh } = item;
    const vertex = nearestCorner(this.scene, hit);
    const [x, y, z] = this.scene.views(mesh).positions().subarray(3 * vertex, 3 * vertex + 3);
    const rig = this.deform.rigOf(mesh);
    const pulled = (by: Vec3Tuple) => withHandle(rig, { vertex, target: plus([x, y, z], by) });
    return this.deform.drag({
      label: "ARAP Drag",
      item,
      ray,
      at: hit.point,
      show: (by) => ({ rig: pulled(by) }),
      solve: (by, protect) =>
        this.scene.deform.applyArap(mesh, arapOptions(this.deform.getSnapshot().arap, pulled(by), protect)),
    });
  }
}

export class KelvinletDragTool extends SurfacePullTool {
  readonly id = "kelvinletDrag";

  override hint(): string {
    return "Press on the mesh and drag: it deforms around that point · Esc stops";
  }

  protected override grab(item: Item, hit: RayHit, ray: PointerRay): Drag | null {
    const { mesh } = item;
    const from = localHitPoint(this.scene, hit);
    return this.deform.drag({
      label: "Kelvinlet Drag",
      item,
      ray,
      at: hit.point,
      show: (by) => ({ rig: this.deform.rigOf(mesh), pull: { from, to: plus(from, by) } }),
      solve: (by, protect) => {
        const { kelvinlet } = this.deform.getSnapshot();
        const load = buildKelvinletLoadFromDrag(kelvinlet.kind, by);
        return this.scene.deform.applyKelvinlet(mesh, kelvinletOptions(kelvinlet, from, load, protect));
      },
    });
  }
}
