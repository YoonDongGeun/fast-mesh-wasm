// Lattice infill (#265): fills the mesh, or the cavity of a hollowed one, with
// thin walls, and keeps those that the viewport shows in it before that.
import type { LatticePreview, MeshHandle } from "fast-mesh-wasm";
import type { Editor } from "../../../editor-core/editor";
import { EditorTool } from "../../../editor-core/editor-tool";
import { fillLattice } from "../../../engine/workbench-ops";
import { worldExtent } from "../../../shared/domain/repair-metrics";
import { DEFAULT_LATTICE_SETTINGS, describeLattice, latticeError, latticeFor, type LatticeSettings } from "../ux/lattice";

/** The walls of a lattice, in the local frame of the mesh they are in. */
export interface ShownLattice {
  readonly mesh: MeshHandle;
  readonly walls: LatticePreview;
}

export interface LatticeState {
  readonly settings: LatticeSettings;
  /** Whether the walls are to show in the mesh before it is filled. */
  readonly isPreviewing: boolean;
  /** Those that show now, on a coarse grid. */
  readonly preview: ShownLattice | null;
}

export class LatticeTool extends EditorTool<LatticeState> {
  readonly id = "lattice";
  override readonly commands = {
    fill: this.command({
      label: "Fill with Lattice",
      run: async (item, { settings }) => {
        const { store, view } = this.editor;
        // Lengths by default go by the size that the mesh has now.
        const { lengths, options, problem } = latticeFor(settings, worldExtent(this.scene, [item]));
        if (problem !== null) {
          throw new Error(problem);
        }
        // The walls it shows are about to be real.
        this.setPreviewing(false);
        const done = await fillLattice({ store, mesh: item.mesh, options }).catch((err: unknown) => {
          throw new Error(latticeError(err));
        });
        const { units } = view.getSnapshot();
        return { value: done, text: describeLattice(item.name, settings.kind, done, lengths.shell, units) };
      },
    }),
  };

  constructor(editor: Editor) {
    super(editor, { settings: DEFAULT_LATTICE_SETTINGS, isPreviewing: false, preview: null });
  }

  override forget(mesh: MeshHandle): void {
    if (this.getSnapshot().preview?.mesh === mesh) {
      this.show(null);
    }
  }

  set(change: Partial<LatticeSettings>): void {
    this.patch({ settings: { ...this.getSnapshot().settings, ...change } });
  }

  setPreviewing(isPreviewing: boolean): void {
    if (isPreviewing !== this.getSnapshot().isPreviewing) {
      this.patch({ isPreviewing, preview: null });
    }
  }

  /** Shows these walls, or none. */
  show(preview: ShownLattice | null): void {
    if (preview !== this.getSnapshot().preview) {
      this.patch({ preview });
    }
  }
}
