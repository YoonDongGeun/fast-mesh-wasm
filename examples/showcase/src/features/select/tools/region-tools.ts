// Clicking a face selects the region it is in: up to the edges that are sharper
// than an angle, or everything that hangs together with it.
import type { MeshHandle } from "fast-mesh-wasm";
import type { ToolInput } from "fast-mesh-wasm/editor";
import { ShowcaseTool } from "../../../editor-core/showcase-tool";
import type { FaceSelectTool } from "./face-select-tool";

abstract class RegionTool<TState extends object = object> extends ShowcaseTool<TState> {
  override readonly viewport = { takesClicks: true, hidesGizmo: true, crosshair: true, gizmoKeysLeave: true };
  override readonly input: ToolInput = {
    onTap: (sample) => {
      const ray = sample.ray?.() ?? null;
      if (ray === null) {
        return false;
      }
      this.ask(
        async () => {
          const hit = await this.meets(ray, this.faces.sides);
          return hit === null ? null : { mesh: hit.mesh, faces: await this.regionOf(hit.mesh, hit.triangle) };
        },
        (region) => {
          if (region !== null) {
            this.faces.takeFrom(region.mesh, region.faces);
          }
        },
      );
      return true;
    },
  };

  constructor(
    protected readonly faces: FaceSelectTool,
    initial: TState,
  ) {
    super(faces.editor, initial);
  }

  protected abstract regionOf(mesh: MeshHandle, triangle: number): Uint32Array | Promise<Uint32Array>;
}

export class CreaseTool extends RegionTool<{ readonly angleDeg: number }> {
  readonly id = "crease";

  constructor(faces: FaceSelectTool) {
    super(faces, { angleDeg: 35 });
  }

  setAngle(angleDeg: number): void {
    this.patch({ angleDeg });
  }

  override hint(): string {
    return "Click a face to select up to the sharp edges around it · Esc stops";
  }

  protected override regionOf(mesh: MeshHandle, triangle: number) {
    return this.scene.repair.selectByCreaseAngle(mesh, triangle, (this.getSnapshot().angleDeg * Math.PI) / 180);
  }
}

export class ShellTool extends RegionTool {
  readonly id = "shell";

  constructor(faces: FaceSelectTool) {
    super(faces, {});
  }

  override hint(): string {
    return "Click a mesh to select the connected piece under the pointer · Esc stops";
  }

  protected override regionOf(mesh: MeshHandle, triangle: number) {
    return this.scene.repair.selectConnectedShell(mesh, triangle);
  }
}
