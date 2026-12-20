// Face selection's scene and app calls (#233): which mesh the tools act
// on, where a selection is stored (`wave6.select.selectedByMesh`, per item
// id), raycasts that skip hidden meshes, and the screen-shape selection
// through `store.scene.repair`.
import type { MeshHandle, RayHit, ScreenSelectOptions, ScreenSelectionShape, Vec3 } from "fast-mesh-wasm";
import { meshState, type SceneStore } from "fast-mesh-wasm/store";
import type { EditorDocument } from "../../../editor-core/document/editor-document";
import type { Item } from "../../../editor-core/document/types";
import type { EditorTools } from "../../../editor-core/state/editor-tools";
import type { Wave6SelectState } from "../../../editor-core/state/types";
import { combineFaceSelection, EMPTY_U32, sanitizeSelectedTriangles } from "./face-sets";

const RAYCAST_HIDDEN_SKIP_LIMIT = 8;

/** Whether the mesh is shown (an unknown mesh counts as shown). */
export function isItemVisible(store: SceneStore, mesh: MeshHandle): boolean {
  const st = meshState(store.getSnapshot(), mesh);
  return st ? st.desired.visible : true;
}

/** Resolves the active item (primary selection when present, else first visible item). */
export function resolveActiveSelectItem(
  doc: Pick<EditorDocument, "getSnapshot">,
  store: SceneStore,
): Item | null {
  const items = doc.getSnapshot().items;
  const primary = store.getSnapshot().selection;
  if (primary !== null) {
    const matched = items.find((it) => it.mesh === primary);
    if (matched) {
      return matched;
    }
  }
  return items.find((it) => isItemVisible(store, it.mesh)) ?? items[0] ?? null;
}

/** Commits a new triangle selection array for `itemId` into `wave6.select.selectedByMesh`. */
export function writeMeshFaceSelection(
  tools: Pick<EditorTools, "updateWave6">,
  itemId: number,
  selected: Uint32Array,
): void {
  tools.updateWave6((prev) => ({
    ...prev,
    select: {
      ...prev.select,
      selectedByMesh: {
        ...prev.select.selectedByMesh,
        [itemId]: selected,
      },
    },
  }));
}

/**
 * Combines `incoming` with the item's current selection (sanitized against
 * its live triangles now, so a selection made before an edit cannot bring
 * back dead slots) by `mode`, stores it and returns it.
 */
export function commitFaceSelection(
  tools: Pick<EditorTools, "getSnapshot" | "updateWave6">,
  store: SceneStore,
  item: Item,
  incoming: Uint32Array,
  mode: Wave6SelectState["combineMode"],
): Uint32Array {
  const indices = store.scene.views(item.mesh).indices();
  const current = sanitizeSelectedTriangles(
    indices,
    tools.getSnapshot().wave6.select.selectedByMesh[item.id] ?? EMPTY_U32,
  );
  const combined = sanitizeSelectedTriangles(indices, combineFaceSelection(current, incoming, mode));
  writeMeshFaceSelection(tools, item.id, combined);
  return combined;
}

/** Raycasts visible scene meshes through `store.scene.inspect.raycast`, skipping hidden meshes. */
export async function raycastVisibleItem(
  store: SceneStore,
  items: readonly Item[],
  origin: Readonly<Vec3>,
  direction: Readonly<Vec3>,
  backfaceCull: boolean,
): Promise<{ item: Item; hit: RayHit } | null> {
  const inspect = store.scene.inspect;
  if (!inspect) {
    return null;
  }
  const byMesh = new Map<MeshHandle, Item>();
  for (const item of items) {
    if (isItemVisible(store, item.mesh)) {
      byMesh.set(item.mesh, item);
    }
  }
  if (byMesh.size === 0) {
    return null;
  }

  let minDistance = 0;
  for (let step = 0; step < RAYCAST_HIDDEN_SKIP_LIMIT; step++) {
    const hit = await Promise.resolve(
      inspect.raycast(origin, direction, {
        minDistance,
        cull: backfaceCull ? "back" : "none",
      }),
    );
    if (!hit) {
      return null;
    }
    const item = byMesh.get(hit.mesh);
    if (item) {
      return { item, hit };
    }
    minDistance = hit.distance + 1e-4;
  }
  return null;
}

/** Runs `repair.selectFacesScreen`, combines with `mode`, and stores into `tools.wave6.select`. */
export async function applyScreenFaceSelection(params: {
  tools: Pick<EditorTools, "getSnapshot" | "updateWave6">;
  store: SceneStore;
  item: Item;
  shape: ScreenSelectionShape;
  options: ScreenSelectOptions;
  combineMode: Wave6SelectState["combineMode"];
}): Promise<Uint32Array> {
  const repair = params.store.scene.repair;
  if (!repair) {
    return EMPTY_U32;
  }
  const incoming = await Promise.resolve(
    repair.selectFacesScreen(params.item.mesh, params.shape, params.options),
  );
  const current = params.tools.getSnapshot().wave6.select.selectedByMesh[params.item.id] ?? EMPTY_U32;
  const combined = combineFaceSelection(current, incoming, params.combineMode);
  writeMeshFaceSelection(params.tools, params.item.id, combined);
  return combined;
}
