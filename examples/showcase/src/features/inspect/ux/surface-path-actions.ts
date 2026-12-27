// Cutting a mesh along a closed path (#252), each inside the caller's transaction.
//
// Trim deletes one side of the loop (`boolean.trimByCurve`). Split keeps both
// sides: it adds a copy of the mesh, trims the mesh to the outside and the copy
// to the inside, and takes the parts the loop is not on out of the copy. The
// copy has the mesh's own coordinates, UVs and placement, so both cuts see the
// same loop, the same part and the same inside.
//
// The engine cuts the part the loop is on and leaves the others alone. A loop
// need not cut anything away (once around a ring, say): the engine still
// imprints it, and reports no removed area. Such a loop is an error.
import type { EditOp, MeshHandle, SceneLike, TrimReport, Vec3 } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { EditorDocument, Item } from "../../../editor-core/document/editor-document";
import { extractLiveMeshData } from "../../../engine/workbench-ops";
import { liveTriangleIds } from "../../../engine/ops/batch-boolean-plan";
import { countLiveTriangles, trianglesOf } from "../../../engine/ops/live-triangles";
import { pathCurve, type SurfacePath } from "./surface-paths";

export type SurfacePathSplitHost = { readonly document: Pick<EditorDocument, "listMesh"> };

/** Which side of the loop Trim keeps. */
export type TrimKeep = "inside" | "outside";

/** Shown when the loop leaves the mesh in one piece. */
export const NO_CUT_MESSAGE = "The loop does not cut the surface into two sides: nothing to trim.";

type TrimCall = (
  mesh: MeshHandle,
  curve: readonly Vec3[],
  options: { closed: boolean; deleteInside: boolean },
) => TrimReport | Promise<TrimReport>;

/** Deletes one side of the loop `curve` from a mesh; throws when that cuts nothing away. */
type CutAway = (mesh: MeshHandle, curve: readonly Vec3[], side: TrimKeep) => Promise<void>;

/** The scene's `boolean.trimByCurve`, on a local `Scene` or a `WorkerScene`, as a {@link CutAway}. */
function cutAwayCall(scene: SceneLike): CutAway {
  const domain = scene.boolean as { trimByCurve?: TrimCall } | undefined;
  const trim = domain?.trimByCurve;
  if (trim === undefined) {
    throw new Error("This scene cannot trim along a curve.");
  }
  return async (mesh, curve, side) => {
    const report = await trim(mesh, curve, { closed: true, deleteInside: side === "inside" });
    if (report.removedArea === 0) {
      throw new Error(NO_CUT_MESSAGE);
    }
  };
}

/** The loop as the trim curve, checked: a closed path with at least three distinct points. */
function loopCurve(path: SurfacePath | null): Vec3[] {
  if (path === null || !path.closed) {
    throw new Error("Close the loop first.");
  }
  const curve = pathCurve(path);
  if (curve.length < 3) {
    throw new Error("The loop is too short to cut along.");
  }
  return curve;
}

/** What a trim did. */
export interface PathTrimResult {
  keep: TrimKeep;
  /** Triangles the mesh has now, the parts the loop is not on included. */
  triangles: number;
}

/**
 * Trims `mesh` along the closed `path`, keeping `keep`. Of the part the loop
 * is on, the inside is the side away from its open edges, or on a closed part
 * the side with the smaller area. Other parts stay. A loop that cuts nothing
 * away throws {@link NO_CUT_MESSAGE}, its imprint in the mesh: run it in a
 * transaction, which takes that back.
 */
export async function trimAlongPath(
  store: SceneStore,
  mesh: MeshHandle,
  path: SurfacePath | null,
  keep: TrimKeep,
): Promise<PathTrimResult> {
  const curve = loopCurve(path);
  const cutAway = cutAwayCall(store.scene);
  await cutAway(mesh, curve, keep === "outside" ? "inside" : "outside");
  return { keep, triangles: trianglesOf(store.scene, mesh) };
}

/** A mesh's index buffer before and after a cut. */
export interface CutIndices {
  before: ArrayLike<number>;
  after: ArrayLike<number>;
}

/**
 * The triangles of a mesh's copy that are on the parts the loop is not on:
 * those that neither the cut of the mesh nor the cut of the copy to the other
 * side changed (every triangle of the loop's part is on one side of it, or
 * across it). `slots[k]` is the slot the copy's triangle `k` has in the mesh.
 */
export function uncutTriangles(slots: ArrayLike<number>, mesh: CutIndices, copy: CutIndices): Uint32Array {
  const same = ({ before, after }: CutIndices, t: number) =>
    before[3 * t] === after[3 * t] && before[3 * t + 1] === after[3 * t + 1] && before[3 * t + 2] === after[3 * t + 2];
  const out: number[] = [];
  for (let k = 0; k < slots.length; k++) {
    if (same(copy, k) && same(mesh, slots[k])) {
      out.push(k);
    }
  }
  return Uint32Array.from(out);
}

/** The edit ops that take `triangles` out of a mesh, with the vertices only they use. */
export function removalOps(
  indices: ArrayLike<number>,
  vertexCount: number,
  triangles: ArrayLike<number>,
): EditOp[] {
  if (triangles.length === 0) {
    return [];
  }
  const gone = new Uint8Array(Math.floor(indices.length / 3));
  const free = new Uint8Array(vertexCount);
  for (let i = 0; i < triangles.length; i++) {
    const t = triangles[i];
    gone[t] = 1;
    for (let c = 3 * t; c < 3 * t + 3; c++) {
      free[indices[c]] = 1;
    }
  }
  for (const t of liveTriangleIds(indices)) {
    if (gone[t] === 0) {
      for (let c = 3 * t; c < 3 * t + 3; c++) {
        free[indices[c]] = 0;
      }
    }
  }
  const vertices: number[] = [];
  for (let v = 0; v < vertexCount; v++) {
    if (free[v] === 1) {
      vertices.push(v);
    }
  }
  return [
    { op: "removeTriangles", triangles: Uint32Array.from(triangles) },
    ...(vertices.length > 0 ? [{ op: "removeVertices" as const, vertices: Uint32Array.from(vertices) }] : []),
  ];
}

/** What a split did: the new mesh holding the inside, and both parts' triangles. */
export interface PathSplitResult {
  inside: Item;
  outsideTriangles: number;
  insideTriangles: number;
}

/**
 * Splits `item` along the closed `path` into two meshes: `item` keeps the
 * outside (and every part the loop is not on), a new mesh named `<name> inside`
 * (listed once both are cut) holds the inside, with the origin, placement and
 * UVs it had there. A loop that cuts nothing away throws {@link NO_CUT_MESSAGE},
 * with the new mesh in the scene: run it in a transaction, which takes that back.
 */
export async function splitAlongPath(
  store: SceneStore,
  host: SurfacePathSplitHost,
  item: Item,
  path: SurfacePath | null,
): Promise<PathSplitResult> {
  const curve = loopCurve(path);
  const cutAway = cutAwayCall(store.scene);
  const scene = store.scene;
  const indices = (mesh: MeshHandle) => scene.views(mesh).indices();
  const before = Uint32Array.from(indices(item.mesh));
  const whole = extractLiveMeshData(scene, item.mesh);
  if (whole.indices.length === 0) {
    throw new Error("The mesh has no triangles to split.");
  }
  const copied = whole.indices.slice(); // a Worker scene takes the added arrays away
  const { origin } = whole;
  const copy = store.addMesh(
    whole.positions.map((x, i) => x + origin[i % 3]),
    whole.indices,
    { origin, undoable: true, ...(whole.uvs ? { uvs: whole.uvs } : {}) },
  );
  store.setPlacement(copy, whole.placement);
  await cutAway(item.mesh, curve, "inside");
  await cutAway(copy, curve, "outside");
  const others = uncutTriangles(
    liveTriangleIds(before),
    { before, after: indices(item.mesh) },
    { before: copied, after: indices(copy) },
  );
  const drop = removalOps(indices(copy), Math.floor(scene.views(copy).positions().length / 3), others);
  if (drop.length > 0) {
    await store.edit(copy, drop);
  }
  const cut = extractLiveMeshData(scene, copy);
  const insideTriangles = cut.indices.length / 3;
  const inside = host.document.listMesh(copy, {
    name: `${item.name} inside`,
    triangles: insideTriangles,
    center: origin,
    radius: cut.radius,
  });
  return { inside, outsideTriangles: countLiveTriangles(indices(item.mesh)), insideTriangles };
}
