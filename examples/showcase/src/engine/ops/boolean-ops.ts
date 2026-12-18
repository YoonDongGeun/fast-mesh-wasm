// Pairwise and N-way Boolean CSG operations across synchronous `Scene` and `WorkerScene`.
import type { BooleanMethod, BooleanOp, BooleanOptions, CsgNode, MeshHandle } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import { bounds } from "../../io/mesh-data";
import { selectMesh } from "../../shared/domain/selection";
import type { MeshItemPort, MeshRegistrationPort } from "../ports";
import {
  batchBooleanTree,
  batchResultName,
  clearMeshOps,
  emptyResultMessage,
  localToWorld,
  remapCorners,
} from "./batch-boolean-plan";
import {
  applyPlacementToStore,
  extractLiveMeshData,
  inOneStep,
  loadedFromSnapshot,
} from "./mesh-snapshot";

export type BooleanOperation = BooleanOp;

function opLabel(op: BooleanOperation): string {
  switch (op) {
    case "union":
      return "union";
    case "intersect":
      return "intersection";
    case "subtract":
      return "difference";
  }
}

export interface BooleanRunResult {
  mesh: MeshHandle;
  name: string;
  triangles: number;
}

function countLiveTriangles(indices: ArrayLike<number>): number {
  let count = 0;
  for (let k = 0; k + 2 < indices.length; k += 3) {
    if (indices[k] !== 0 || indices[k + 1] !== 0 || indices[k + 2] !== 0) {
      count++;
    }
  }
  return count;
}

/**
 * Runs Boolean CSG (`union` | `intersect` | `subtract`) on both sync `Scene`
 * and `WorkerScene`, as one undo step: undo removes the result mesh
 * (`keepOriginals`), or restores the target and brings the source back.
 */
export async function runBooleanCsg(params: {
  store: SceneStore;
  app: MeshRegistrationPort;
  target: MeshItemPort;
  source: MeshItemPort;
  op: BooleanOperation;
  keepOriginals: boolean;
}): Promise<BooleanRunResult> {
  const { store, app, target, source, op, keepOriginals } = params;
  const label = opLabel(op);
  const scene = store.scene;
  const booleanDomain = scene.boolean;
  if (!booleanDomain) {
    throw new Error("Boolean CSG domain is unavailable on the current scene.");
  }

  if (keepOriginals) {
    const snap = extractLiveMeshData(scene, target.mesh);
    const { copy, resultMesh } = await inOneStep(store, app, async () => {
      const made = app.addMesh(
        store,
        {
          name: `${target.name} ${label} ${source.name}`,
          ...loadedFromSnapshot(snap),
          ...(snap.colors ? { colors: snap.colors } : {}),
          ...(snap.uvs ? { uvs: snap.uvs } : {}),
          volumeId: null,
          preset: null,
        },
        { undoable: true },
      );
      applyPlacementToStore(store, made.mesh, snap.placement);
      const result = await booleanDomain(made.mesh, source.mesh, op);
      return { copy: made, resultMesh: result };
    });
    const liveCount = countLiveTriangles(scene.views(resultMesh).indices());
    selectMesh(app, (m) => store.select(m), store.getSnapshot().selection, resultMesh, false);
    return { mesh: resultMesh, name: copy.name, triangles: liveCount };
  }

  const resultMesh = await inOneStep(store, app, async () => {
    const result = await booleanDomain(target.mesh, source.mesh, op);
    if (source.mesh !== target.mesh) {
      app.removeMesh(store, source);
    }
    return result;
  });
  const liveCount = countLiveTriangles(scene.views(resultMesh).indices());
  selectMesh(app, (m) => store.select(m), store.getSnapshot().selection, resultMesh, false);
  return { mesh: resultMesh, name: target.name, triangles: liveCount };
}

/** What a multi-mesh boolean did: the mesh holding the result, its name and triangles. */
export interface BatchBooleanRunResult {
  mesh: MeshHandle;
  name: string;
  triangles: number;
}

/**
 * Replaces `mesh`'s live geometry with world-space `positions` and compact
 * triangle `corners`: a clear-and-add edit, then the triangles over the new
 * vertex ids (two edits, so the caller's step makes them one undo step).
 */
async function writeWorldGeometry(
  store: SceneStore,
  mesh: MeshHandle,
  positions: Float64Array,
  corners: Uint32Array,
): Promise<void> {
  const views = store.scene.views(mesh);
  const clear = clearMeshOps(Math.floor(views.positions().length / 3), views.indices());
  const added = await store.edit(mesh, [...clear, { op: "addVertices", positions }]);
  const ids = added.added[clear.length];
  if (ids === undefined || ids.length !== positions.length / 3) {
    throw new Error("The edit did not report the added vertices.");
  }
  await store.edit(mesh, [{ op: "addTriangles", triangles: remapCorners(corners, ids) }]);
}

/**
 * The N-way boolean (#254) over `inputs`, the primary first, through
 * `boolean.booleanBatch` on either scene (`op` folds every input, or takes
 * the others from the primary; see `batchBooleanTree`). The engine writes
 * the result to a scratch mesh, read and removed here; then, as one undo
 * step:
 *
 * - `keepInputs`: the result is added as a new mesh. Undo removes it; the
 *   inputs never change.
 * - otherwise the primary takes the result in place (keeping its name and
 *   placement) and the other inputs are removed. Undo restores every input.
 *
 * An empty result (inputs that do not overlap, say) throws before anything
 * changes.
 */
export async function runBatchBoolean(params: {
  store: SceneStore;
  app: MeshRegistrationPort;
  inputs: readonly MeshItemPort[];
  op: BooleanOperation;
  keepInputs: boolean;
  method?: BooleanMethod;
}): Promise<BatchBooleanRunResult> {
  const { store, app, inputs, op, keepInputs, method } = params;
  const scene = store.scene;
  const domain = scene.boolean as
    | {
        booleanBatch?: (
          meshes: readonly MeshHandle[],
          tree: CsgNode,
          options?: BooleanOptions,
        ) => MeshHandle | Promise<MeshHandle>;
      }
    | undefined;
  if (domain?.booleanBatch === undefined) {
    throw new Error("This scene has no multi-mesh boolean.");
  }
  const tree = batchBooleanTree(op, inputs.length);
  const scratch = await domain.booleanBatch(
    inputs.map((i) => i.mesh),
    tree,
    method === undefined ? undefined : { method },
  );
  let positions: Float64Array;
  let corners: Uint32Array;
  try {
    const snap = extractLiveMeshData(scene, scratch);
    positions = localToWorld(scene.matrix4(scratch), snap.positions);
    corners = snap.indices;
  } finally {
    store.removeMesh(scratch);
  }
  if (corners.length === 0) {
    throw new Error(emptyResultMessage(op));
  }
  const triangles = corners.length / 3;

  if (keepInputs) {
    const { center, radius } = bounds(positions);
    const mesh = store.addMesh(positions, corners, { origin: center, undoable: true });
    const item = app.listMesh(mesh, { name: batchResultName(op, inputs), triangles, center, radius });
    selectMesh(app, (m) => store.select(m), store.getSnapshot().selection, mesh, false);
    return { mesh, name: item.name, triangles };
  }

  const [primary, ...others] = inputs;
  await inOneStep(store, app, async () => {
    await writeWorldGeometry(store, primary.mesh, positions, corners);
    for (const other of others) {
      app.removeMesh(store, other);
    }
  });
  selectMesh(app, (m) => store.select(m), store.getSnapshot().selection, primary.mesh, false);
  return { mesh: primary.mesh, name: primary.name, triangles };
}
