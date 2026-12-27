// Placement & Datum (#256): puts the selected mesh on the origin, or where it
// goes by what is clicked on it (a sub-tool for each way of that), or bakes
// where it is into its vertices.
import type { MeshHandle } from "fast-mesh-wasm";
import type { Item } from "../../../editor-core/document/types";
import type { Editor } from "../../../editor-core/editor";
import { EditorTool } from "../../../editor-core/editor-tool";
import { applyTransform, placeMesh } from "../../../engine/ops/placement-ops";
import { moveToOrigin, type OriginAnchor, planeToWorld, sub } from "../../../shared/domain/placement-math";
import { formatLength } from "../../../shared/ux/units";
import type { PlacementAxes, PlacementWay, PlacementWayId, Spot } from "../ux/placement-ways";
import { PlacementPickTool } from "./placement-pick-tool";

export class PlacementTool extends EditorTool<PlacementAxes> {
  readonly id = "placement";
  readonly picks: Readonly<Record<PlacementWayId, PlacementPickTool>> = {
    layFlat: new PlacementPickTool(this, "layFlat"),
    alignPoints: new PlacementPickTool(this, "alignPoints"),
    alignFace: new PlacementPickTool(this, "alignFace"),
    datum321: new PlacementPickTool(this, "datum321"),
  };
  override readonly subTools = Object.values(this.picks);
  override readonly commands = {
    center: this.#toOrigin("Move to Origin (Center)", "center"),
    bottom: this.#toOrigin("Move to Origin (Bottom)", "bottom"),
    /** Bakes the placement into the vertices. Says whether there was something to bake. */
    applyTransform: this.command({
      label: "Apply Transform",
      run: async ({ mesh }, _axes, ctx) => {
        this.#stopPicking();
        const { document, store } = this.editor;
        const before = this.scene.matrix4(mesh);
        const applied = await applyTransform(store, mesh);
        if (applied && !ctx.signal.aborted) {
          const after = this.scene.matrix4(mesh);
          ctx.recordEntry({
            undo: () => document.keepInPlace(mesh, after, before),
            redo: () => document.keepInPlace(mesh, before, after),
          });
          document.keepInPlace(mesh, before, after);
        }
        const isFar = this.scene.placement(mesh).translation.some((c) => c !== 0);
        const text = isFar
          ? `${applied ? "Only a translation is left" : "Already only a translation"}: the mesh is too far from its origin to do without`
          : `The placement ${applied ? "is now" : "already is"} the identity`;
        return { value: applied, text };
      },
    }),
    /** Places a mesh by the spots clicked on it. */
    place: this.command({
      label: "Place by Clicks",
      on: (_axes, way: PlacementWay, mesh: MeshHandle, spots: readonly Spot[]) => {
        const item = this.editor.document.itemOf(mesh);
        return item === undefined ? null : { item, way, spots };
      },
      labelFor: ({ way }) => way.label,
      run: async ({ item: { mesh }, way, spots }, axes) => {
        const placed = placeMesh(this.editor.store, mesh, (it) => {
          const inWorld = spots.map(({ point, normal }) => planeToWorld(it.matrix, point, normal));
          return way.place(it, inWorld, axes);
        });
        return { text: placed === null ? "Already in place" : way.report(axes) };
      },
    }),
  };

  constructor(editor: Editor) {
    super(editor, { up: "z", target: "+z" });
  }

  /** The last click places the mesh at once: none is waited for until it is asked for. */
  override initialSubTool(): null {
    return null;
  }

  /** What is placed is the selected mesh, and nothing without one. */
  protected override get workItem(): Item | null {
    return this.editor.selectedItem;
  }

  /** The mesh to click on: the selected one, unless it is locked. */
  get target(): MeshHandle | null {
    const item = this.workItem;
    return item === null || item.locked ? null : item.mesh;
  }

  /** What was said of a mesh goes with it. */
  override forget(mesh: MeshHandle): void {
    if (this.getSnapshot().report?.mesh === mesh) {
      this.clearReport();
    }
  }

  set(change: Partial<PlacementAxes>): void {
    this.patch(change);
  }

  /** Moves the middle of the mesh, or of its bottom, to the origin. */
  #toOrigin(label: string, anchor: OriginAnchor) {
    return this.command({
      label,
      run: async ({ mesh }, { up }) => {
        this.#stopPicking();
        const { store, view } = this.editor;
        const from = this.scene.placement(mesh).translation;
        const placed = placeMesh(store, mesh, (it) => moveToOrigin(it, anchor, up));
        if (placed === null) {
          return { text: "Already there" };
        }
        const way = Math.hypot(...sub(placed.translation, from));
        return { text: `Moved by ${formatLength(way, view.getSnapshot().units)}` };
      },
    });
  }

  #stopPicking(): void {
    if (this.isOn) {
      this.editor.toolbox.open(this.id, null);
    }
  }
}
