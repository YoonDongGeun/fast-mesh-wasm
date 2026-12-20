// Pure mesh picker helpers shared by transform commands and UI panels.
import type { MeshHandle } from "fast-mesh-wasm";

/** `current` while it is loaded and not `exclude`, else the first mesh other than `exclude`. */
export function pickDistinctMesh(
  items: readonly { readonly mesh: MeshHandle }[],
  exclude: MeshHandle | null,
  current: MeshHandle | null,
): MeshHandle | null {
  if (current !== null && items.some((i) => i.mesh === current) && current !== exclude) {
    return current;
  }
  return items.find((i) => i.mesh !== exclude)?.mesh ?? null;
}

/** `pick` while it is loaded, else `selection` while it is loaded, else the first mesh. */
export function resolveMesh(
  items: readonly { readonly mesh: MeshHandle }[],
  pick: MeshHandle | null,
  selection: MeshHandle | null,
): MeshHandle | null {
  const loaded = (m: MeshHandle | null) => m !== null && items.some((i) => i.mesh === m);
  return loaded(pick) ? pick : loaded(selection) ? selection : (items[0]?.mesh ?? null);
}
