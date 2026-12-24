// Shared mesh creation, scaling, landing, and section-contour extraction helpers
// promoted to `engine/ops/` so features never cross-depend on `features/home/`.
import type { MeshHandle, PrimitiveMesh, PrimitiveShape, Scene, SceneLike, SectionHandle, SectionPlane } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { bounds } from "../../io/mesh-data";
import { type ContourLike, toContourLikes } from "../../io/report";
import type { Vec3 } from "../../shared/domain/vec3";
import type { MeshItemPort, MeshRegistrationPort } from "../ports";
import { ensureWave6Wasm } from "../wave6-wasm-lazy";
import { isWorkerScene } from "../workbench-ops";

/** The most triangles the create dialog builds at once, to keep the page responsive. */
export const MAX_CREATE_TRIANGLES = 10_000_000;

/** How long parameter edits settle before the preview regenerates. */
export const PREVIEW_DEBOUNCE_MS = 120;

/** 1, 2 or 5 times a power of ten, the nearest to `x` (on a log scale). */
export function niceSize(x: number): number {
  if (!(x > 0) || !Number.isFinite(x)) {
    return 1;
  }
  const p = 10 ** Math.floor(Math.log10(x));
  const m = x / p;
  const step = m < Math.sqrt(2) ? 1 : m < Math.sqrt(10) ? 2 : m < Math.sqrt(50) ? 5 : 10;
  return step * p;
}

/**
 * The base size in millimetres: twice the median radius of `items` rounded to
 * 1, 2 or 5 times a power of ten; 2 mm in an empty scene.
 */
export function defaultBaseSize(items: readonly Pick<MeshItemPort, "radius">[]): number {
  const radii = items.map((i) => i.radius).filter((r) => r > 0 && Number.isFinite(r));
  if (radii.length === 0) {
    return 2;
  }
  radii.sort((a, b) => a - b);
  return niceSize(2 * radii[Math.floor(radii.length / 2)]);
}

/** `base`, or `base 2`, `base 3`, ... : the first not among `names`. */
export function uniqueName(base: string, names: readonly string[]): string {
  const taken = new Set(names);
  if (!taken.has(base)) {
    return base;
  }
  let n = 2;
  while (taken.has(`${base} ${n}`)) {
    n++;
  }
  return `${base} ${n}`;
}

/** Generates `shape` in the Worker scene's Worker, or on the main thread for synchronous `Scene`. */
export function generateShape(scene: SceneLike, shape: PrimitiveShape): Promise<PrimitiveMesh> {
  if (isWorkerScene(scene)) {
    return scene.generatePrimitive(shape);
  }
  return ensureWave6Wasm().then((m) => m.generatePrimitive(shape));
}

function eulerXyzMat3(deg: readonly [number, number, number]): [number, number, number, number, number, number, number, number, number] {
  const k = Math.PI / 180;
  const rx = deg[0] * k;
  const ry = deg[1] * k;
  const rz = deg[2] * k;
  const a = Math.cos(rx);
  const b = Math.sin(rx);
  const c = Math.cos(ry);
  const d = Math.sin(ry);
  const e = Math.cos(rz);
  const f = Math.sin(rz);
  const ae = a * e;
  const af = a * f;
  const be = b * e;
  const bf = b * f;
  return [
    c * e,
    -c * f,
    d,
    af + be * d,
    ae - bf * d,
    -b * c,
    bf - ae * d,
    be + af * d,
    a * c,
  ];
}

/** `positions` rotated by `rotationDeg` (Euler XYZ) and moved to `centre`, in `f64`. */
export function placePositions(positions: Float32Array, centre: Readonly<Vec3>, rotationDeg: Readonly<Vec3>): Float64Array {
  const r = eulerXyzMat3([rotationDeg[0], rotationDeg[1], rotationDeg[2]]);
  const out = new Float64Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    out[i] = centre[0] + r[0] * x + r[1] * y + r[2] * z;
    out[i + 1] = centre[1] + r[3] * x + r[4] * y + r[5] * z;
    out[i + 2] = centre[2] + r[6] * x + r[7] * y + r[8] * z;
  }
  return out;
}

/** Where and as what a created mesh lands. */
export interface CreatePlacement {
  name: string;
  /** World millimetres: the mesh origin, where the gizmo sits. */
  centre: Vec3;
  /** Euler XYZ degrees, baked into the positions. */
  rotationDeg: Vec3;
}

/**
 * Settles once the scene has `mesh` (a Worker scene adds it later): resolves
 * also when it is gone again by then (undone), rejects when its add failed.
 */
export function landed(store: SceneStore, mesh: MeshHandle): Promise<void> {
  return new Promise((resolve, reject) => {
    let off: (() => void) | undefined;
    const check = (): boolean => {
      const state = store.getSnapshot().meshes.get(mesh);
      if (state?.status === "computing") {
        return false;
      }
      off?.();
      if (state?.status === "error") {
        reject(state.error ?? new Error("The mesh could not be added."));
      } else {
        resolve();
      }
      return true;
    };
    if (!check()) {
      off = store.subscribe(check);
    }
  });
}

/**
 * Settles once the scene has all of `items`, which were just added. Those it
 * refused leave the list: it never had them, so neither an undo nor a
 * cancelled edit takes them out. Rejects then.
 */
export async function allLanded<T extends { readonly mesh: MeshHandle }>(
  store: SceneStore,
  app: { removeMesh(store: SceneStore, item: T, options: { undoable: boolean }): void },
  items: readonly T[],
): Promise<void> {
  const results = await Promise.allSettled(items.map((item) => landed(store, item.mesh)));
  const refused = items.filter((_, k) => results[k].status === "rejected");
  for (const item of refused) {
    app.removeMesh(store, item, { undoable: false });
  }
  const first = results.find((r) => r.status === "rejected");
  if (first !== undefined) {
    throw first.reason;
  }
}

/**
 * Adds `mesh` to the scene and the list as one undo step, with its origin at `place.centre`.
 * The item lists at once; `done` settles when the mesh has landed, and on failure it is removed again.
 */
export function addPrimitive<TApp extends MeshRegistrationPort>(
  store: SceneStore,
  app: TApp,
  mesh: PrimitiveMesh,
  place: CreatePlacement,
): { item: ReturnType<TApp["listMesh"]>; done: Promise<void> } {
  const world = placePositions(mesh.positions, place.centre, place.rotationDeg);
  const handle: MeshHandle = store.addMesh(world, mesh.indices, { origin: place.centre, undoable: true });
  const item = app.listMesh(handle, {
    name: place.name,
    triangles: mesh.indices.length / 3,
    center: [place.centre[0], place.centre[1], place.centre[2]],
    radius: bounds(world).radius,
  }) as ReturnType<TApp["listMesh"]>;
  const done = landed(store, handle).catch((e: unknown) => {
    app.removeMesh(store, item, { undoable: false });
    throw e;
  });
  return { item, done };
}

/**
 * Reads the live section's closed contours over every cut mesh, in the section
 * frame for DXF/SVG export or polyline keeping. Meshes the section rejects
 * (removed meanwhile) are skipped.
 */
export function readSectionContours(
  store: SceneStore,
  scene: Scene | WorkerScene,
  handle: unknown,
  plane: SectionPlane,
): { origin: SectionPlane["origin"]; normal: SectionPlane["normal"]; contours: ContourLike[] } | null {
  const section = handle as SectionHandle;
  const meshes = store.getSnapshot().sections.get(section)?.desired.meshes ?? [];
  const contours: ContourLike[] = [];
  for (const mesh of meshes) {
    try {
      contours.push(...toContourLikes(scene.section(section, mesh)));
    } catch {
      // Removed meanwhile (or never cut): that mesh contributes nothing.
    }
  }
  return { origin: plane.origin, normal: plane.normal, contours };
}
