// Placement & Datum (#256): puts the selected mesh on the origin, or where it
// goes by what is clicked on it (a sub-tool for each way of that), or bakes
// where it is into its vertices. Each is one edit.
import type { MeshHandle } from "fast-mesh-wasm";
import type { Editor } from "../../../editor-core/editor";
import { ShowcaseTool } from "../../../editor-core/showcase-tool";
import { placeMesh } from "../../../engine/ops/placement-ops";
import { type OriginAnchor, planeToWorld, sub } from "../../../shared/domain/placement-math";
import { formatLength } from "../../../shared/ux/units";
import type { PlacementAxes, PlacementWay, PlacementWayId, Spot } from "../ux/placement-ways";
import { PlacementPickTool } from "./placement-pick-tool";

export interface PlacementState {
  /** How the last one went, and on which mesh. */
  readonly report: { readonly mesh: MeshHandle; readonly text: string; readonly error: boolean } | null;
}

export class PlacementTool extends ShowcaseTool<PlacementState> {
  readonly id = "placement";
  readonly picks: Readonly<Record<PlacementWayId, PlacementPickTool>> = {
    layFlat: new PlacementPickTool(this, "layFlat"),
    alignPoints: new PlacementPickTool(this, "alignPoints"),
    alignFace: new PlacementPickTool(this, "alignFace"),
    datum321: new PlacementPickTool(this, "datum321"),
  };
  override readonly subTools = Object.values(this.picks);

  constructor(editor: Editor) {
    super(editor, { report: null });
  }

  /** The last click places the mesh at once: none is waited for until it is asked for. */
  override initialSubTool(): null {
    return null;
  }

  override forget(mesh: MeshHandle): void {
    if (mesh === this.getSnapshot().report?.mesh) {
      this.clearReport();
    }
  }

  /** The mesh to place: the selected one, unless it is locked. */
  get target(): MeshHandle | null {
    const item = this.editor.selectedItem;
    return item === null || item.locked ? null : item.mesh;
  }

  get axes(): PlacementAxes {
    const { upAxis, alignTargetAxis } = this.editor.commands.transform.state.getSnapshot();
    return { up: upAxis, target: alignTargetAxis };
  }

  /** Places the mesh by the spots clicked on it. */
  place(way: PlacementWay, mesh: MeshHandle, spots: readonly Spot[]): void {
    const { document, runner, store } = this.editor;
    const { axes } = this;
    const onError = (err: unknown) => this.#report(mesh, err instanceof Error ? err.message : String(err), true);
    runner.runSync({ label: way.label, detail: document.itemOf(mesh)?.name, changes: [mesh], onError }, () => {
      const placed = placeMesh(store, mesh, (it) => {
        const inWorld = spots.map(({ point, normal }) => planeToWorld(it.matrix, point, normal));
        return way.place(it, inWorld, axes);
      });
      this.#report(mesh, placed === null ? "Already in place" : way.report(axes));
    });
  }

  /** Moves the middle of the mesh, or of its bottom, to the origin. */
  toOrigin(anchor: OriginAnchor): void {
    const { commands, document, edits, store, view } = this.editor;
    const { moveToOriginBottom, moveToOriginCenter, state } = commands.transform;
    const move = anchor === "center" ? moveToOriginCenter : moveToOriginBottom;
    const mesh = this.target;
    if (mesh === null || !move.canExecute(mesh)) {
      return;
    }
    this.#stopPicking();
    // In turn: how far it goes is known once what came before it has landed.
    edits.whenIdle(() => {
      if (document.itemOf(mesh) === undefined) {
        return;
      }
      commands.transform.patch({ error: null });
      const before = store.scene.placement(mesh).translation;
      const placed = move.execute(mesh);
      const { error } = state.getSnapshot();
      if (error !== null) {
        this.#report(mesh, error, true);
      } else if (placed === null) {
        this.#report(mesh, "Already at the origin");
      } else if (placed !== undefined) {
        const way = formatLength(Math.hypot(...sub(placed.translation, before)), view.getSnapshot().units);
        this.#report(mesh, `${anchor === "center" ? "Centre" : "Bottom centre"} moved to the origin (${way})`);
      }
    });
  }

  /** Bakes the placement into the vertices. Says whether there was something to bake. */
  async applyTransform(): Promise<boolean> {
    const { commands, store } = this.editor;
    const { applyTransform, state } = commands.transform;
    const mesh = this.target;
    if (mesh === null || !applyTransform.canExecute(mesh)) {
      return false;
    }
    this.#stopPicking();
    commands.transform.patch({ error: null });
    const applied = await applyTransform.execute(mesh);
    const { error } = state.getSnapshot();
    if (applied === undefined) {
      if (error !== null) {
        this.#report(mesh, error, true);
      }
      return false;
    }
    const stays = store.scene.placement(mesh).translation.some((c) => c !== 0);
    if (applied) {
      this.#report(
        mesh,
        stays
          ? "Transform applied: so far from the mesh's origin, the placement keeps a translation"
          : "Transform applied: the placement is now the identity",
      );
    } else {
      this.#report(
        mesh,
        stays
          ? "The placement is only a translation, which stays so far from the mesh's origin"
          : "The placement already is the identity",
      );
    }
    return applied;
  }

  clearReport(): void {
    this.patch({ report: null });
  }

  #report(mesh: MeshHandle, text: string, error = false): void {
    this.patch({ report: { mesh, text, error } });
  }

  #stopPicking(): void {
    if (this.isOn) {
      this.editor.toolbox.open(this.id, null);
    }
  }
}
