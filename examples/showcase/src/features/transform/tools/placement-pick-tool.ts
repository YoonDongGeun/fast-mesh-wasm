// Takes the points of one of the ways in `placement-ways.ts`. They are kept in
// the mesh's own coordinates and go where it goes. The last one turns the tool
// off and places the mesh.
import type { MeshHandle, RayHit } from "fast-mesh-wasm";
import type { ToolInput } from "fast-mesh-wasm/editor";
import { EditorTool, watch } from "../../../editor-core/editor-tool";
import { localHitNormal, localHitPoint } from "../../../engine/ops/surface-raycast";
import { PLACEMENT_WAYS, type PlacementWay, type PlacementWayId, type Spot } from "../ux/placement-ways";
import type { PlacementTool } from "./placement-tool";

export interface PlacementPickState {
  readonly mesh: MeshHandle | null;
  /** What was clicked so far, in the mesh's own coordinates. */
  readonly spots: readonly Spot[];
}

const NOTHING: PlacementPickState = { mesh: null, spots: [] };

export class PlacementPickTool extends EditorTool<PlacementPickState> {
  readonly way: PlacementWay;
  override readonly viewport = { takesClicks: true, hidesGizmo: true, crosshair: true };
  override readonly input: ToolInput = {
    onTap: (sample) =>
      this.pick(sample, (hit) => this.#land(hit), { accept: (mesh) => mesh === this.getSnapshot().mesh }),
  };
  readonly #placement: PlacementTool;

  constructor(
    placement: PlacementTool,
    readonly id: PlacementWayId,
  ) {
    super(placement.editor, NOTHING);
    this.#placement = placement;
    this.way = PLACEMENT_WAYS[id];
  }

  override onOpen(signal: AbortSignal): void {
    super.onOpen(signal);
    const { document, store, toolbox } = this.editor;
    const mesh = this.#placement.target;
    this.patch({ mesh });
    this.#placement.clearReport();
    watch(signal, [store, document], () => {
      if (this.#placement.target !== mesh) {
        toolbox.back();
      }
    });
  }

  override onClose(): void {
    this.patch(NOTHING);
  }

  /** What to click next. */
  get prompt(): string {
    return this.way.prompt(this.getSnapshot().spots.length, this.#placement.getSnapshot());
  }

  override hint(): string {
    return `${this.prompt} · Esc cancels`;
  }

  #land(hit: RayHit | null): void {
    const { mesh, spots } = this.getSnapshot();
    const normal = hit === null ? null : localHitNormal(this.scene, hit);
    if (mesh === null || hit === null || normal === null) {
      return;
    }
    const all = [...spots, { point: localHitPoint(this.scene, hit), normal }];
    const { place } = this.#placement.commands;
    if (all.length < this.way.groups.length) {
      this.patch({ spots: all });
    } else if (place.canExecute(this.way, mesh, all)) {
      this.editor.toolbox.back();
      void place.execute(this.way, mesh, all);
    }
  }
}
