// Paints the mask: the part of a mesh that the brushes leave as it is. It is no
// change to the mesh, so no transaction; what is painted holds until it is cleared.
import type { MeshHandle, Vec3 } from "fast-mesh-wasm";
import type { Drag } from "../../../editor-core/drag-input";
import { reflectCenters, toSymmetry } from "../ux/sculpt-brush";
import { SurfaceBrush } from "./brush-tool";
import type { SculptTool } from "./sculpt-tool";

export interface MaskToolState {
  /** Its radius as a share of the mesh's: it fits whichever mesh it is on. */
  readonly size: number;
}

export class MaskTool extends SurfaceBrush<MaskToolState> {
  readonly id = "mask";
  override readonly viewport = { takesClicks: true, hidesGizmo: true };

  constructor(sculpt: SculptTool) {
    super(sculpt, { size: 0.25 });
  }

  override hint(): string {
    return "Hover any visible mesh · drag to paint mask · Esc disarms";
  }

  override radiusOn(mesh: MeshHandle): number {
    return this.getSnapshot().size * this.sculpt.meshRadius(mesh);
  }

  setSize(size: number): void {
    this.patch({ size });
  }

  protected override hold(mesh: MeshHandle, from: Vec3): Drag {
    const { sculpt } = this;
    const paint = (at: Vec3) => {
      const centers = reflectCenters(at, toSymmetry(sculpt.getSnapshot().symmetry));
      return sculpt.mask.paint(mesh, centers, this.radiusOn(mesh), () => this.isOn);
    };
    void paint(from);
    const painting = new AbortController();
    // It goes on once the last place is painted.
    sculpt.lead(painting.signal, (hit) => {
      const at = sculpt.placeOn(mesh, hit);
      return at === null ? undefined : paint(at);
    });
    const end = () => painting.abort();
    return { move: (sample) => sculpt.track(sample), drop: end, cancel: end };
  }
}
