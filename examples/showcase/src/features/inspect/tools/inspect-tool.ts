// Measuring by clicks, each of which lands on the vertex nearest to it: two for
// a distance, three for an angle, one to read a value. What was measured stays
// when the tool is closed: distance and angle are points of the world, which
// the document and the object info keep, and the value is of a vertex, which
// goes with its mesh.
import type { MeshHandle } from "fast-mesh-wasm";
import type { ToolInput } from "fast-mesh-wasm/editor";
import type { Editor } from "../../../editor-core/editor";
import { ShowcaseTool } from "../../../editor-core/showcase-tool";
import type { Vec3 } from "../../../shared/domain/vec3";
import { nextAnglePoints } from "../ux/angle-measure";
import { objectInfoOf } from "../ux/object-info-state";
import { pickFromHit, type SurfacePick } from "../ux/surface-paths";

/** The vertex whose value is read. */
export interface InspectQuery extends SurfacePick {
  readonly mesh: MeshHandle;
}

export interface InspectState {
  readonly query: InspectQuery | null;
}

/** Clicks on the vertices of any mesh. A click beside them changes nothing, not even the selection. */
class VertexClicks extends ShowcaseTool {
  override readonly viewport = { keepsSelection: true };
  override readonly input: ToolInput = {
    onTap: (sample) =>
      this.pick(sample, (hit) => {
        if (hit !== null) {
          this.land({ mesh: hit.mesh, ...pickFromHit(this.scene, hit) });
        }
      }),
  };

  constructor(
    editor: Editor,
    readonly id: string,
    private readonly next: () => string,
    private readonly land: (vertex: InspectQuery) => void,
  ) {
    super(editor, {});
  }

  override hint(): string {
    return `${this.next()} · Esc stops`;
  }
}

export class InspectTool extends ShowcaseTool<InspectState> {
  readonly id = "inspect";
  override readonly subTools = [
    new VertexClicks(
      this.editor,
      "ruler",
      () => (this.#halfRuler === null ? "Click the first vertex" : "Click the second vertex"),
      ({ point }) => {
        const a = this.#halfRuler;
        this.editor.document.setRuler(a === null ? { a: point, b: null } : { a, b: point });
      },
    ),
    new VertexClicks(
      this.editor,
      "angle",
      () => "Click three vertices: the second one is the angle's vertex",
      ({ point }) => {
        const info = objectInfoOf(this.editor);
        info.set({ angle: nextAnglePoints(info.getSnapshot().angle, point) });
      },
    ),
    new VertexClicks(
      this.editor,
      "query",
      () => "Click a vertex to read its value",
      (query) => this.patch({ query }),
    ),
  ];

  constructor(editor: Editor) {
    super(editor, { query: null });
  }

  override forget(mesh: MeshHandle): void {
    if (this.getSnapshot().query?.mesh === mesh) {
      this.clearQuery();
    }
  }

  clearQuery(): void {
    this.patch({ query: null });
  }

  /** The first point of a distance that still wants its second. */
  get #halfRuler(): Vec3 | null {
    const { ruler } = this.editor.document.getSnapshot();
    return ruler?.b === null ? ruler.a : null;
  }
}
