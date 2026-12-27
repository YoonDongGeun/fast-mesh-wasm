// The colours that a map lays over a mesh. One colouring shows at a time: the
// one asked for last, whichever the engine finds first.
import type { Editor } from "../../../editor-core/editor";
import type { SurfaceFieldOverlayData } from "../../../editor-core/state/types";
import { clearSurfaceField } from "./surface-field";

let asked = 0;
/** The colours of the maps, with the place of their ask among all. */
const places = new WeakMap<SurfaceFieldOverlayData, number>();

/** A map that is asked for. Once it is found it takes the place of what was asked for before it. */
export class MapAsk {
  readonly #editor: Editor;
  readonly #place = ++asked;

  constructor(editor: Editor) {
    this.#editor = editor;
  }

  /**
   * Ends the surface field there is, unless `signal` is aborted: once no
   * command runs any longer, for one may yet come of that. To be awaited before
   * the engine is asked: a field found after it was asked for later.
   */
  async makeRoom(signal: AbortSignal): Promise<void> {
    const { document, runner } = this.#editor;
    while (runner.busy) {
      await new Promise<void>((resolve) => {
        const off = runner.subscribe(() => {
          off();
          resolve();
        });
      });
    }
    if (!signal.aborted && document.getSnapshot().surfaceField.mode !== "none") {
      clearSurfaceField(this.#editor);
    }
  }

  /** Shows the map, unless other colours were asked for later, or its mesh left. Says whether it shows. */
  show(map: SurfaceFieldOverlayData): boolean {
    const { document } = this.#editor;
    const { items, surfaceField, surfaceFieldValues: shown } = document.getSnapshot();
    if (
      surfaceField.mode !== "none" ||
      (shown !== null && (places.get(shown) ?? 0) > this.#place) ||
      !items.some((item) => item.mesh === map.mesh)
    ) {
      return false;
    }
    places.set(map, this.#place);
    document.setSurfaceFieldValues(map);
    return true;
  }
}
