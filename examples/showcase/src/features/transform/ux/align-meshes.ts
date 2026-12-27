// Which meshes an alignment is about. The command palette asks as well, on the
// first screen: import nothing heavy here.
import type { MeshHandle } from "fast-mesh-wasm";
import type { EditorDocumentSnapshot } from "../../../editor-core/document/types";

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

/** The mesh an alignment moves and the one that stays. */
export interface AlignMeshes {
  readonly moving: MeshHandle;
  readonly fixed: MeshHandle;
}

/** The two meshes to align: those chosen for it, else the selected one and another. `null` without two meshes. */
export function alignMeshes(
  { items, alignPair }: Pick<EditorDocumentSnapshot, "items" | "alignPair">,
  selection: MeshHandle | null,
): AlignMeshes | null {
  const moving = resolveMesh(items, alignPair.moving, selection);
  const fixed = pickDistinctMesh(items, moving, alignPair.fixed);
  return moving === null || fixed === null ? null : { moving, fixed };
}
