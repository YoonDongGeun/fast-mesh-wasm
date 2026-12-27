// Extrude (#262): the selected faces pulled out of the mesh, or its open boundary
// brought down to a flat base.
import type { MeshHandle } from "fast-mesh-wasm";
import { facesToChange, selectedFacesOf } from "../../../editor-core/document/selected-faces";
import type { Item } from "../../../editor-core/document/types";
import type { Editor } from "../../../editor-core/editor";
import { EditorTool } from "../../../editor-core/editor-tool";
import { runExtrudeBase, runExtrudeFaces } from "../../../engine/workbench-ops";
import {
  DEFAULT_BASE_DIRECTION,
  describeExtrudeBase,
  describeExtrudeFaces,
  type ExtrudeBaseFields,
  extrudeBaseOptions,
  extrudeFacesBlocked,
  type ExtrudeFacesFields,
  extrudeFacesOptions,
} from "../ux/extrude";

export interface ExtrudeState {
  readonly faces: ExtrudeFacesFields;
  readonly base: ExtrudeBaseFields;
  /** The faces of the last result that touch or cross each other. */
  readonly crossing: { readonly item: Item; readonly faces: Uint32Array } | null;
}

export class ExtrudeTool extends EditorTool<ExtrudeState> {
  readonly id = "extrude";
  override readonly commands = {
    faces: this.command({
      label: "Extrude faces",
      on: ({ faces }) => {
        const item = this.workItem;
        const selected = item === null ? 0 : selectedFacesOf(this.editor, item).length;
        return extrudeFacesBlocked(selected, faces.distance) ? null : item;
      },
      run: async (item, { faces }) => {
        this.patch({ crossing: null });
        const { store, view } = this.editor;
        const triangles = facesToChange(this.editor, item);
        const done = await runExtrudeFaces({ store, mesh: item.mesh, triangles, options: extrudeFacesOptions(faces) });
        this.#offerCrossing(item, done.selfIntersections);
        return { value: done, text: describeExtrudeFaces(done, faces.distance, view.getSnapshot().units) };
      },
    }),
    base: this.command({
      label: "Extrude base",
      run: async (item, { base }) => {
        this.patch({ crossing: null });
        const { store, view } = this.editor;
        const done = await runExtrudeBase({ store, mesh: item.mesh, options: extrudeBaseOptions(base) });
        this.#offerCrossing(item, done.selfIntersections);
        return { value: done, text: describeExtrudeBase(done, base.direction, view.getSnapshot().units) };
      },
    }),
  };

  constructor(editor: Editor) {
    super(editor, {
      faces: { distance: 1, direction: "region" },
      base: { direction: DEFAULT_BASE_DIRECTION, plane: "below", offset: 2, at: 0, allLoops: false, refine: true },
      crossing: null,
    });
  }

  setFaces(change: Partial<ExtrudeFacesFields>): void {
    this.patch({ faces: { ...this.getSnapshot().faces, ...change } });
  }

  setBase(change: Partial<ExtrudeBaseFields>): void {
    const base = { ...this.getSnapshot().base, ...change };
    this.patch({ base: { ...base, offset: Math.max(0, base.offset) } });
  }

  /** Selects the crossing faces, to have a look at them. */
  selectCrossing(): void {
    const { crossing } = this.getSnapshot();
    if (crossing !== null) {
      this.editor.document.setSelectedFaces(crossing.item.id, crossing.faces);
      this.patch({ crossing: null });
    }
  }

  override onClose(): void {
    this.patch({ crossing: null });
  }

  override forget(mesh: MeshHandle): void {
    if (this.getSnapshot().crossing?.item.mesh === mesh) {
      this.patch({ crossing: null });
    }
  }

  #offerCrossing(item: Item, faces: Uint32Array | null): void {
    if (faces !== null && faces.length > 0) {
      this.patch({ crossing: { item, faces } });
    }
  }
}
