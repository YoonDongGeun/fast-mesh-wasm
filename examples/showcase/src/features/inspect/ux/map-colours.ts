// The colours that a map lays over a mesh. One colouring shows at a time, the
// one asked for last: a map that another overtook while the engine was looking
// for it does not show.
import type { Editor } from "../../../editor-core/editor";
import type { SurfaceFieldOverlayData } from "../../../editor-core/state/types";

/** To be called when a map is asked for: ends a surface field. Returns what {@link showMap} has to find. */
export function makeRoomForMap({ commands, document }: Editor): SurfaceFieldOverlayData | null {
  if (document.getSnapshot().surfaceField.mode !== "none") {
    commands.inspect.clearSurfaceField.execute();
  }
  return document.getSnapshot().surfaceFieldValues;
}

/** Shows a map, unless another colouring came after `before`, or its mesh left. Says whether it shows. */
export function showMap(
  { document }: Editor,
  map: SurfaceFieldOverlayData,
  before: SurfaceFieldOverlayData | null,
): boolean {
  const { items, surfaceField, surfaceFieldValues } = document.getSnapshot();
  if (
    surfaceFieldValues !== before ||
    surfaceField.mode !== "none" ||
    !items.some((item) => item.mesh === map.mesh)
  ) {
    return false;
  }
  document.setSurfaceFieldValues(map);
  return true;
}
