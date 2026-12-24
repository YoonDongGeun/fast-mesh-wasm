import type { Editor } from "../src/editor-core";
// The geodesic map and surface path ux logic (#252) against the real engine:
// picks snap to vertices in world coordinates, path taps start, extend and
// close a path (queued in tap order, stale legs dropped), legs follow the
// surface, the trim curve and the drawn segments, which scene changes clear
// the picks, trim and split along a closed loop (one undo step each, on a
// local scene and a real Worker one, and refusing a loop that separates
// nothing), and the geodesic map's readouts, legend and iso-lines.
import { Worker } from "node:worker_threads";
import { generatePrimitive, init, type MeshChange, type MeshHandle, type RayHit, Scene, type SceneLike } from "fast-mesh-wasm";
import { createSceneStore, type SceneStore } from "fast-mesh-wasm/store";
import { createWorkerScene, type WorkerLike } from "fast-mesh-wasm/worker";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Item } from "../src/editor-core/state/types";
import { blobbySphere, demoMeshes, openShellWithPiece } from "../src/io/demo";
import {
  autoIsoSpacing,
  geodesicLegend,
  geodesicOverlay,
  geodesicReadoutLines,
  isoLevelSpacing,
  isoLineSegments,
  MAX_ISO_LEVELS,
  runGeodesicMap,
  sameGeodesicRequest,
  summarizeDistances,
} from "../src/features/inspect/ux/geodesic-map";
import {
  closeSurfaceLoop,
  landSurfacePick,
  NO_CUT_MESSAGE,
  queueSurfaceTap,
  removalOps,
  splitAlongPath,
  surfacePathIdle,
  trimAlongPath,
  uncutTriangles,
} from "../src/features/inspect/ux/surface-path-actions";
import {
  addSource,
  canClose,
  clearedPicks,
  closePath,
  DEFAULT_SURFACE_PATH_TOOL,
  extendPath,
  legFromSurfacePath,
  type PathLeg,
  pathCurve,
  pathLength,
  pathReadout,
  pathSegments,
  pathTapAction,
  pickFromHit,
  polylineLength,
  slowMethodNote,
  startPath,
  surfacePathOf,
  type SurfacePath,
  type SurfacePick,
  surfacePicksChanged,
  traceLeg,
  undoPathPoint,
} from "../src/features/inspect/ux/surface-paths";
import { geodesicRequestOf } from "../src/features/inspect/ux/use-geodesic-map";
import { asEdit, createTestEditor } from "./helpers/editor-harness";

beforeAll(async () => {
  await init();
});

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const fn of cleanups.splice(0).reverse()) {
    fn();
  }
});

type V3 = [number, number, number];

/** The triangles an index buffer holds, dead slots (`0, 0, 0`) left out. */
function liveTriangleCount(indices: ArrayLike<number>): number {
  let n = 0;
  for (let k = 0; k + 2 < indices.length; k += 3) {
    if (indices[k] !== 0 || indices[k + 1] !== 0 || indices[k + 2] !== 0) {
      n++;
    }
  }
  return n;
}

/** The vertices the live triangles use. */
function liveVertices(indices: ArrayLike<number>): Set<number> {
  const out = new Set<number>();
  for (let k = 0; k + 2 < indices.length; k += 3) {
    const corners = [indices[k], indices[k + 1], indices[k + 2]];
    if (corners.some((c) => c !== 0)) {
      corners.forEach((c) => out.add(c));
    }
  }
  return out;
}

/** A unit UV sphere around `c` (32 segments, 16 rings): 482 vertices, 960 triangles. */
function sphere(c: V3 = [0, 0, 0], radius = 1) {
  return blobbySphere(c, radius, 32, 16, 0);
}

function setup(opts: { translate?: V3 } = {}) {
  const scene = new Scene();
  const store = createSceneStore(scene);
  const { editor } = createTestEditor({ store });
  const data = sphere();
  const item = editor.document.addMesh(store, {
    name: "Ball",
    positions: data.positions,
    indices: data.indices,
    center: [0, 0, 0],
    radius: 1,
    volumeId: null,
    preset: null,
  });
  if (opts.translate !== undefined) {
    store.setPlacement(item.mesh, { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: opts.translate });
  }
  store.select(item.mesh);
  store.commitFrame();
  scene.clearHistory();
  cleanups.push(() => {
    store.dispose();
    scene.free();
  });
  return { scene, store, editor, item };
}

/** The engine's hit on the ray from outside the sphere (at `centre + 3 dir`) toward its centre. */
function hitToward(scene: Scene, dir: V3, centre: V3 = [0, 0, 0]): RayHit {
  const len = Math.hypot(...dir);
  const d: V3 = [dir[0] / len, dir[1] / len, dir[2] / len];
  const hit = scene.raycast([centre[0] + 3 * d[0], centre[1] + 3 * d[1], centre[2] + 3 * d[2]], [-d[0], -d[1], -d[2]]);
  if (hit === null) {
    throw new Error("missed the sphere");
  }
  return hit;
}

/** Four directions around the +Y pole, `polar` radians down from it. */
function capDirections(polar = 0.7): V3[] {
  return [0, 1, 2, 3].map((k) => {
    const phi = (k * Math.PI) / 2 + 0.2;
    return [Math.sin(polar) * Math.cos(phi), Math.cos(polar), Math.sin(polar) * Math.sin(phi)];
  });
}

/** The world area of a mesh's live triangles. */
function area(scene: Pick<SceneLike, "views" | "matrix4">, mesh: MeshHandle): number {
  const v = scene.views(mesh);
  const p = v.positions();
  const ix = v.indices();
  const m = scene.matrix4(mesh);
  const w = (i: number): V3 => [
    m[0] * p[3 * i] + m[4] * p[3 * i + 1] + m[8] * p[3 * i + 2] + m[12],
    m[1] * p[3 * i] + m[5] * p[3 * i + 1] + m[9] * p[3 * i + 2] + m[13],
    m[2] * p[3 * i] + m[6] * p[3 * i + 1] + m[10] * p[3 * i + 2] + m[14],
  ];
  let sum = 0;
  for (let k = 0; k + 2 < ix.length; k += 3) {
    if (ix[k] === 0 && ix[k + 1] === 0 && ix[k + 2] === 0) continue;
    const [a, b, c] = [w(ix[k]), w(ix[k + 1]), w(ix[k + 2])];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const s = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    sum += 0.5 * Math.hypot(u[1] * s[2] - u[2] * s[1], u[2] * s[0] - u[0] * s[2], u[0] * s[1] - u[1] * s[0]);
  }
  return sum;
}

/** A scene whose surface queries answer with promises, as a `WorkerScene` does. */
function asyncScene(scene: Scene): SceneLike {
  const inspect = scene.inspect;
  const later = <T>(v: T) => new Promise<T>((resolve) => setTimeout(() => resolve(v), 0));
  return {
    views: (m: MeshHandle) => scene.views(m),
    matrix4: (m: MeshHandle) => scene.matrix4(m),
    inspect: {
      ...inspect,
      geodesicDistances: (m: MeshHandle, s: number | readonly number[], o?: Parameters<typeof inspect.geodesicDistances>[2]) =>
        later(inspect.geodesicDistances(m, s, o)),
      shortestSurfacePath: (m: MeshHandle, s: number | readonly number[], t: number, o?: Parameters<typeof inspect.shortestSurfacePath>[3]) =>
        later(inspect.shortestSurfacePath(m, s, t, o)),
    },
  } as unknown as SceneLike;
}

/** Arms `mode` on `item` directly (the panel's arm does the same, plus disarming other tools). */
function arm(editor: Editor, item: Item, mode: "sources" | "path") {
  surfacePathOf(editor).set({ ...surfacePathOf(editor).getSnapshot(), mesh: item.mesh, armed: mode });
}

/** Lands taps toward `dirs` in order (through the queue, as the canvas does) and waits for them. */
async function tap(editor: Editor, scene: Scene | SceneLike, real: Scene, dirs: readonly V3[]) {
  for (const d of dirs) {
    void queueSurfaceTap(editor, scene as SceneLike, Promise.resolve(hitToward(real, d)));
  }
  await surfacePathIdle(editor);
}

/** A closed four-point loop around the +Y cap of the sphere. */
async function closedLoop(editor: Editor, scene: Scene, item: Item): Promise<SurfacePath> {
  arm(editor, item, "path");
  const dirs = capDirections();
  await tap(editor, scene, scene, [...dirs, dirs[0]]);
  const path = surfacePathOf(editor).getSnapshot().path;
  expect(path?.closed).toBe(true);
  return path!;
}

/** Trim and Split as the panel's buttons run them: one edit. */
const trimmed = (editor: Editor, item: Item, path: SurfacePath | null, keep: "inside" | "outside") =>
  asEdit(editor, () => trimAlongPath(editor.store, item.mesh, path, keep));
const splitUp = (editor: Editor, item: Item, path: SurfacePath) =>
  asEdit(editor, () => splitAlongPath(editor.store, editor, item, path));

describe("picks", () => {
  it("snap_to_the_hit_triangle's_nearest_vertex_in_world_coordinates", () => {
    const { scene, store, item } = setup({ translate: [10, 0, 0] });
    const hit = hitToward(scene, [0, 1, 0], [10, 0, 0]);
    const pick = pickFromHit(scene, hit);
    const local = scene.views(item.mesh).positions();
    // The +Y pole is vertex 0, at the placement's translation plus (0, 1, 0).
    expect(pick.slot).toBe(0);
    expect(local[0]).toBeCloseTo(0, 6);
    expect(pick.point[0]).toBeCloseTo(10, 5);
    expect(pick.point[1]).toBeCloseTo(1, 5);
    void store;
  });

  it("the_slow_method_is_announced_on_large_meshes_only", () => {
    expect(slowMethodNote("heatMethod", 299_999)).toBeNull();
    expect(slowMethodNote("heatMethod", 1_046_528)).toContain("1046528 triangles");
    expect(slowMethodNote("dijkstra", 5_000_000)).toBeNull();
  });

  it("a_source_is_added_once", () => {
    const a: SurfacePick = { slot: 3, point: [0, 0, 0] };
    const b: SurfacePick = { slot: 4, point: [1, 0, 0] };
    const one = addSource([], a);
    expect(one).toEqual([a]);
    expect(addSource(one, { ...a })).toBe(one);
    expect(addSource(one, b)).toEqual([a, b]);
  });

  it("cleared_picks_keep_only_the_method", () => {
    const s = { ...DEFAULT_SURFACE_PATH_TOOL, method: "heatMethod" as const, armed: "path" as const, sources: [{ slot: 1, point: [0, 0, 0] as V3 }] };
    const c = clearedPicks(s);
    expect(c).toEqual({ ...DEFAULT_SURFACE_PATH_TOOL, method: "heatMethod" });
  });
});

describe("path steps", () => {
  const p = (slot: number): SurfacePick => ({ slot, point: [slot, 0, 0] });
  const leg = (length: number): PathLeg => ({
    positions: Float64Array.from([0, 0, 0, length, 0, 0]),
    normals: Float32Array.from([0, 0, 1, 0, 0, 1]),
    length,
  });

  it("taps_start_extend_close_and_ignore", () => {
    expect(pathTapAction(null, p(1))).toEqual({ kind: "start" });
    let path = startPath(p(1));
    expect(pathTapAction(path, p(1))).toEqual({ kind: "ignore", reason: null });
    expect(pathTapAction(path, p(2))).toEqual({ kind: "extend", from: p(1) });
    path = extendPath(path, p(2), leg(1));
    // Two points cannot close yet.
    expect(pathTapAction(path, p(1)).kind).toBe("ignore");
    expect(canClose(path)).toBe(false);
    path = extendPath(path, p(3), leg(2));
    expect(canClose(path)).toBe(true);
    expect(pathTapAction(path, p(2))).toEqual({ kind: "ignore", reason: "That point is already on the path." });
    expect(pathTapAction(path, p(1))).toEqual({ kind: "close", from: p(3), to: p(1) });
    path = closePath(path, leg(3));
    expect(path.closed).toBe(true);
    expect(canClose(path)).toBe(false);
    expect(pathTapAction(path, p(9)).kind).toBe("ignore");
    expect(pathLength(path)).toBe(6);
  });

  it("undo_reopens_a_loop_then_drops_points", () => {
    let path: SurfacePath | null = closePath(extendPath(extendPath(startPath(p(1)), p(2), leg(1)), p(3), leg(2)), leg(3));
    path = undoPathPoint(path);
    expect(path).toMatchObject({ closed: false });
    expect(path!.points.map((q) => q.slot)).toEqual([1, 2, 3]);
    expect(path!.legs).toHaveLength(2);
    path = undoPathPoint(path!);
    expect(path!.points.map((q) => q.slot)).toEqual([1, 2]);
    expect(path!.legs).toHaveLength(1);
    path = undoPathPoint(path!);
    expect(path!.points.map((q) => q.slot)).toEqual([1]);
    expect(undoPathPoint(path!)).toBeNull();
  });

  it("the_trim_curve_joins_legs_once_and_drops_the_repeated_start", () => {
    const l = (pts: number[][]): PathLeg => ({
      positions: Float64Array.from(pts.flat()),
      normals: new Float32Array(3 * pts.length),
      length: polylineLength(pts.flat()),
    });
    const path: SurfacePath = {
      points: [p(1), p(2), p(3)],
      legs: [l([[0, 0, 0], [0.5, 0, 0], [1, 0, 0]]), l([[1, 0, 0], [1, 1, 0]]), l([[1, 1, 0], [0, 0, 0]])],
      closed: true,
    };
    expect(pathCurve(path)).toEqual([
      [0, 0, 0],
      [0.5, 0, 0],
      [1, 0, 0],
      [1, 1, 0],
    ]);
    expect(pathLength(path)).toBeCloseTo(2 + Math.SQRT2, 12);
  });

  it("drawn_segments_pair_points_and_move_along_the_normals", () => {
    const path: SurfacePath = {
      points: [p(1), p(2)],
      legs: [{ positions: Float64Array.from([0, 0, 0, 1, 0, 0, 2, 0, 0]), normals: Float32Array.from([0, 0, 1, 0, 1, 0, 0, 0, 1]), length: 2 }],
      closed: false,
    };
    expect(Array.from(pathSegments(path, 0))).toEqual([0, 0, 0, 1, 0, 0, 1, 0, 0, 2, 0, 0]);
    expect(Array.from(pathSegments(path, 0.5))).toEqual([0, 0, 0.5, 1, 0.5, 0, 1, 0.5, 0, 2, 0, 0.5]);
    expect(pathSegments(null, 1)).toHaveLength(0);
  });

  it("the_readout_counts_points_and_follows_the_unit", () => {
    expect(pathReadout(null, "mm")).toBeNull();
    expect(pathReadout(startPath(p(1)), "mm")).toBe("1 point · click the next point");
    // 12.7 + 12.7 + 25.4 mm.
    const path = closePath(extendPath(extendPath(startPath(p(1)), p(2), leg(12.7)), p(3), leg(12.7)), leg(25.4));
    expect(pathReadout(path, "mm")).toBe("3 points · 50.8 mm · closed loop");
    expect(pathReadout(path, "in")).toBe("3 points · 2 in · closed loop");
  });
});

describe("legs on the surface", () => {
  it("run_from_vertex_to_vertex_along_the_surface_with_outward_normals", async () => {
    const { scene, item } = setup();
    const [d0, d1] = capDirections();
    const a = pickFromHit(scene, hitToward(scene, d0));
    const b = pickFromHit(scene, hitToward(scene, d1));
    const leg = await traceLeg(scene, item.mesh, a, b, "dijkstra");
    const n = leg.positions.length / 3;
    expect(n).toBeGreaterThan(2);
    for (let k = 0; k < 3; k++) {
      expect(leg.positions[k]).toBeCloseTo(a.point[k], 5);
      expect(leg.positions[3 * (n - 1) + k]).toBeCloseTo(b.point[k], 5);
    }
    const chord = Math.hypot(a.point[0] - b.point[0], a.point[1] - b.point[1], a.point[2] - b.point[2]);
    expect(leg.length).toBeGreaterThan(chord);
    expect(leg.length).toBeLessThan(chord * 1.2);
    for (let i = 0; i < n; i++) {
      const nx = leg.normals[3 * i];
      const ny = leg.normals[3 * i + 1];
      const nz = leg.normals[3 * i + 2];
      expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 5);
      // Outward on a sphere around the origin.
      expect(nx * leg.positions[3 * i] + ny * leg.positions[3 * i + 1] + nz * leg.positions[3 * i + 2]).toBeGreaterThan(0.9);
    }
  });

  it("a_promise_answering_scene_gives_the_same_leg", async () => {
    const { scene, item } = setup();
    const [d0, , d2] = capDirections();
    const a = pickFromHit(scene, hitToward(scene, d0));
    const b = pickFromHit(scene, hitToward(scene, d2));
    const local = await traceLeg(scene, item.mesh, a, b, "heatMethod");
    const remote = await traceLeg(asyncScene(scene), item.mesh, a, b, "heatMethod");
    expect(Array.from(remote.positions)).toEqual(Array.from(local.positions));
    expect(remote.length).toBe(local.length);
  });

  it("the_leg_follows_the_placement", () => {
    const { scene, item } = setup({ translate: [5, 0, 0] });
    const raw = scene.inspect.shortestSurfacePath(item.mesh, 0, 40);
    const leg = legFromSurfacePath(scene, item.mesh, raw);
    expect(leg.positions[0]).toBeCloseTo(5, 5);
    expect(leg.length).toBeCloseTo(polylineLength(raw.flatMap((q) => q.position)), 9);
  });
});

describe("taps", () => {
  it("land_sources_on_the_armed_mesh_only", async () => {
    const { scene, store, editor, item } = setup();
    const data = sphere([4, 0, 0]);
    const other = editor.document.addMesh(store, { name: "Other", positions: data.positions, indices: data.indices, center: [4, 0, 0], radius: 1, volumeId: null, preset: null });
    // Nothing armed: nothing lands.
    await landSurfacePick(editor, scene, hitToward(scene, [0, 1, 0]));
    expect(surfacePathOf(editor).getSnapshot().sources).toHaveLength(0);
    arm(editor, item, "sources");
    await tap(editor, scene, scene, [[0, 1, 0], [0, 1, 0], [1, 0, 0]]);
    expect(surfacePathOf(editor).getSnapshot().sources.map((s) => s.slot)).toEqual([0, pickFromHit(scene, hitToward(scene, [1, 0, 0])).slot]);
    // A hit on the other mesh does nothing.
    await landSurfacePick(editor, scene, hitToward(scene, [0, 1, 0], [4, 0, 0]));
    expect(surfacePathOf(editor).getSnapshot().sources).toHaveLength(2);
    void other;
  });

  it("draw_a_path_in_tap_order_and_close_it_on_the_first_point", async () => {
    const { scene, editor, item } = setup();
    arm(editor, item, "path");
    const worker = asyncScene(scene);
    const dirs = capDirections();
    await tap(editor, worker, scene, dirs);
    let path = surfacePathOf(editor).getSnapshot().path!;
    expect(path.points.map((q) => q.slot)).toEqual(dirs.map((d) => pickFromHit(scene, hitToward(scene, d)).slot));
    expect(path.legs).toHaveLength(3);
    expect(path.closed).toBe(false);
    expect(surfacePathOf(editor).getSnapshot().tracing).toBe(0);
    await tap(editor, worker, scene, [dirs[0]]);
    path = surfacePathOf(editor).getSnapshot().path!;
    expect(path.closed).toBe(true);
    expect(path.legs).toHaveLength(4);
    // Every leg ends where the next begins.
    for (let i = 0; i < 4; i++) {
      const a = path.legs[i].positions;
      const b = path.legs[(i + 1) % 4].positions;
      expect([a[a.length - 3], a[a.length - 2], a[a.length - 1]]).toEqual([b[0], b[1], b[2]]);
    }
    // Taps on a closed loop say what to do.
    await tap(editor, worker, scene, [[0, 1, 0]]);
    expect(surfacePathOf(editor).getSnapshot().error).toMatch(/closed/);
  });

  it("close_loop_traces_back_to_the_first_point", async () => {
    const { scene, editor, item } = setup();
    arm(editor, item, "path");
    await tap(editor, scene, scene, capDirections().slice(0, 3));
    await closeSurfaceLoop(editor, scene);
    const path = surfacePathOf(editor).getSnapshot().path!;
    expect(path.closed).toBe(true);
    expect(path.legs).toHaveLength(3);
    const last = path.legs[2].positions;
    expect([last[last.length - 3], last[last.length - 2], last[last.length - 1]]).toEqual(path.points[0].point);
  });

  it("a_leg_landing_after_its_path_was_cleared_is_dropped", async () => {
    const { scene, editor, item } = setup();
    arm(editor, item, "path");
    const worker = asyncScene(scene);
    const dirs = capDirections();
    await tap(editor, worker, scene, [dirs[0]]);
    void queueSurfaceTap(editor, worker, Promise.resolve(hitToward(scene, dirs[1])));
    // The leg is tracing now: Clear wins.
    await Promise.resolve();
    await Promise.resolve();
    surfacePathOf(editor).set({ path: null });
    await surfacePathIdle(editor);
    expect(surfacePathOf(editor).getSnapshot().path).toBeNull();
    expect(surfacePathOf(editor).getSnapshot().tracing).toBe(0);
  });

  it("points_on_separate_parts_say_so_and_leave_the_path", async () => {
    const scene = new Scene();
    const store = createSceneStore(scene);
    const { editor } = createTestEditor();
    cleanups.push(() => {
      store.dispose();
      scene.free();
    });
    const a = sphere();
    const b = sphere([3, 0, 0]);
    const nv = a.positions.length / 3;
    const positions = Float64Array.from([...a.positions, ...b.positions]);
    const indices = Uint32Array.from([...a.indices, ...b.indices.map((v) => v + nv)]);
    const item = editor.document.addMesh(store, { name: "Pair", positions, indices, center: [0, 0, 0], radius: 3, volumeId: null, preset: null });
    store.commitFrame();
    arm(editor, item, "path");
    for (const method of ["dijkstra", "heatMethod"] as const) {
      surfacePathOf(editor).set({ method, path: null, error: null });
      await tap(editor, scene, scene, [[0, 1, 0]]);
      void queueSurfaceTap(editor, scene, Promise.resolve(hitToward(scene, [0, 1, 0], [3, 0, 0])));
      await surfacePathIdle(editor);
      const s = surfacePathOf(editor).getSnapshot();
      expect(s.path?.points).toHaveLength(1);
      expect(s.tracing).toBe(0);
      expect(s.error).toBe("These points are on separate parts of the mesh: no surface path joins them.");
    }
    // A good tap (on the first part, away from the second) clears the error.
    await tap(editor, scene, scene, [[-1, 0, 0]]);
    expect(surfacePathOf(editor).getSnapshot().error).toBeNull();
    expect(surfacePathOf(editor).getSnapshot().path?.points).toHaveLength(2);
  });

  it("a_failed_raycast_drops_only_its_tap", async () => {
    const { scene, editor, item } = setup();
    arm(editor, item, "sources");
    void queueSurfaceTap(editor, scene, Promise.reject(new Error("gone")));
    await tap(editor, scene, scene, [[0, 1, 0]]);
    expect(surfacePathOf(editor).getSnapshot().sources.map((s) => s.slot)).toEqual([0]);
  });
});

describe("scene changes", () => {
  const mesh = { id: "a" } as unknown as MeshHandle;
  const other = { id: "b" } as unknown as MeshHandle;
  const change = (m: MeshHandle, patch: Partial<MeshChange> = {}): MeshChange => ({
    mesh: m,
    added: false,
    removed: false,
    placementChanged: false,
    capacityChanged: false,
    positions: [],
    normals: [],
    colors: [],
    indices: [],
    fieldsChanged: [],
    sectionsChanged: [],
    ...patch,
  });

  it("shape_placement_and_removal_clear_the_picks", () => {
    expect(surfacePicksChanged([change(mesh, { positions: [[0, 3]] })], mesh)).toBe(true);
    expect(surfacePicksChanged([change(mesh, { indices: "all" })], mesh)).toBe(true);
    expect(surfacePicksChanged([change(mesh, { placementChanged: true })], mesh)).toBe(true);
    expect(surfacePicksChanged([change(mesh, { capacityChanged: true })], mesh)).toBe(true);
    expect(surfacePicksChanged([change(mesh, { removed: true })], mesh)).toBe(true);
  });

  it("colours_and_other_meshes_do_not", () => {
    expect(surfacePicksChanged([], mesh)).toBe(false);
    expect(surfacePicksChanged([change(mesh, { colors: "all", normals: "all" })], mesh)).toBe(false);
    expect(surfacePicksChanged([change(other, { positions: "all", removed: true })], mesh)).toBe(false);
  });

  it("the_queries_record_no_change", async () => {
    const { scene, editor, item } = setup();
    arm(editor, item, "path");
    await tap(editor, scene, scene, capDirections());
    await runGeodesicMap(scene, { mesh: item.mesh, sources: [0], method: "heatMethod" });
    expect(surfacePicksChanged(scene.commitFrame(), item.mesh)).toBe(false);
  });
});

describe("trim and split", () => {
  it("trim_keeps_either_side_as_one_undo_step", async () => {
    const { scene, store, editor, item } = setup();
    const path = await closedLoop(editor, scene, item);
    const whole = area(scene, item.mesh);
    const before = liveTriangleCount(scene.views(item.mesh).indices());

    const inside = await trimmed(editor, item, path, "inside");
    expect(inside.keep).toBe("inside");
    const insideArea = area(scene, item.mesh);
    expect(insideArea).toBeLessThan(whole / 2);
    expect(inside.triangles).toBe(liveTriangleCount(scene.views(item.mesh).indices()));
    // One undo step puts the whole mesh back.
    store.undo();
    expect(scene.canUndo()).toBe(false);
    expect(liveTriangleCount(scene.views(item.mesh).indices())).toBe(before);
    expect(area(scene, item.mesh)).toBeCloseTo(whole, 9);

    await trimmed(editor, item, path, "outside");
    const outsideArea = area(scene, item.mesh);
    expect(outsideArea).toBeGreaterThan(whole / 2);
    // The two sides make up the whole surface.
    expect(insideArea + outsideArea).toBeCloseTo(whole, 4);
    store.undo();
    expect(scene.canUndo()).toBe(false);
  });

  it("trim_needs_a_closed_loop", async () => {
    const { editor, item } = setup();
    await expect(trimmed(editor, item, null, "inside")).rejects.toThrow(/Close the loop/);
    const open = startPath({ slot: 0, point: [0, 1, 0] });
    await expect(trimmed(editor, item, open, "inside")).rejects.toThrow(/Close the loop/);
  });

  it("split_makes_two_meshes_as_one_undo_step", async () => {
    const { scene, store, editor, item } = setup({ translate: [0.5, -0.25, 0] });
    store.commitFrame();
    scene.clearHistory();
    // The picks follow the placement: taps toward the moved sphere.
    surfacePathOf(editor).set({ ...surfacePathOf(editor).getSnapshot(), mesh: item.mesh, armed: "path" });
    const dirs = capDirections();
    for (const d of [...dirs, dirs[0]]) {
      void queueSurfaceTap(editor, scene, Promise.resolve(hitToward(scene, d, [0.5, -0.25, 0])));
    }
    await surfacePathIdle(editor);
    const path = surfacePathOf(editor).getSnapshot().path!;
    expect(path.closed).toBe(true);
    const whole = area(scene, item.mesh);
    const before = liveTriangleCount(scene.views(item.mesh).indices());

    const r = await splitUp(editor, item, path);
    expect(r.inside.name).toBe("Ball inside");
    expect(editor.document.getSnapshot().items.map((i) => i.name)).toEqual(["Ball", "Ball inside"]);
    const outerArea = area(scene, item.mesh);
    const innerArea = area(scene, r.inside.mesh);
    expect(innerArea).toBeLessThan(outerArea);
    expect(innerArea + outerArea).toBeCloseTo(whole, 3);
    expect(r.outsideTriangles).toBe(liveTriangleCount(scene.views(item.mesh).indices()));
    expect(r.insideTriangles).toBe(liveTriangleCount(scene.views(r.inside.mesh).indices()));
    // The inside sits where it was cut from: the mesh's own placement.
    expect(scene.placement(r.inside.mesh).translation).toEqual([0.5, -0.25, 0]);
    // One undo makes the mesh whole and removes the new one (#271).
    store.undo();
    expect(scene.canUndo()).toBe(false);
    expect(liveTriangleCount(scene.views(item.mesh).indices())).toBe(before);
    expect(scene.has(r.inside.mesh)).toBe(false);
    store.redo();
    expect(area(scene, r.inside.mesh)).toBeCloseTo(innerArea, 9);
  });

  it("a_failed_split_removes_the_new_mesh", async () => {
    const { scene, store, editor, item } = setup();
    const path = await closedLoop(editor, scene, item);
    const meshes = () => store.getSnapshot().meshes.size;
    const n = meshes();
    const broken: SurfacePath = { ...path, legs: path.legs.map((l) => ({ ...l, positions: l.positions.map(() => Number.NaN) })) };
    await expect(splitUp(editor, item, broken)).rejects.toThrow();
    expect(meshes()).toBe(n);
    expect(editor.document.getSnapshot().items).toHaveLength(1);
    expect(scene.canUndo()).toBe(false);
  });
});

/** The SDK's Node worker-thread stand-in for the browser engine Worker. */
class NodeWorker implements WorkerLike {
  readonly worker = new Worker(new URL("../../../packages/fast-mesh-wasm/test/harness/node-worker.mjs", import.meta.url), {
    workerData: { serve: true },
  });
  readonly #message: ((e: { data: unknown }) => void)[] = [];
  readonly #error: ((e: unknown) => void)[] = [];

  constructor() {
    this.worker.on("message", (data: unknown) => {
      for (const cb of this.#message) {
        cb({ data });
      }
    });
    this.worker.on("error", (e) => {
      for (const cb of this.#error) {
        cb(e);
      }
    });
  }

  postMessage(msg: unknown, transfer?: Transferable[]): void {
    this.worker.postMessage(msg, transfer as never);
  }

  addEventListener(type: "message" | "error", cb: (e: never) => void): void {
    (type === "message" ? this.#message : this.#error).push(cb as (e: unknown) => void);
  }

  terminate(): void {
    void this.worker.terminate();
  }
}

/** Frames until the Worker has answered everything sent (at once on a local scene). */
async function settle(store: SceneStore): Promise<void> {
  await store.settleStep();
  for (let k = 0; k < 2000; k++) {
    store.commitFrame();
    if (store.mode === "local") {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 2));
    if (store.getSnapshot().status !== "computing") {
      store.commitFrame();
      return;
    }
  }
  throw new Error("the store did not settle");
}

/** A store over a local `Scene` or a real `WorkerScene`. */
async function host(kind: "local" | "worker"): Promise<{ store: SceneStore; editor: Editor }> {
  if (kind === "local") {
    const scene = new Scene();
    const store = createSceneStore(scene);
    cleanups.push(() => {
      store.dispose();
      scene.free();
    });
    return { store, editor: createTestEditor({ store }).editor };
  }
  const scene = await createWorkerScene({ createWorker: () => new NodeWorker() });
  const store = createSceneStore(scene);
  cleanups.push(() => {
    store.dispose();
    scene.terminate();
  });
  return { store, editor: createTestEditor({ store }).editor };
}

/** Adds a mesh whose local vertices are `positions` and waits until the engine has it. */
async function listed(store: SceneStore, editor: Editor, name: string, positions: Float64Array, indices: Uint32Array): Promise<Item> {
  const item = editor.document.addMesh(store, { name, positions, indices, center: [0, 0, 0], radius: 1.5, volumeId: null, preset: null });
  await settle(store);
  return item;
}

/** The vertex slots nearest to the given local points. */
function nearestSlots(scene: SceneLike, mesh: MeshHandle, points: readonly V3[]): number[] {
  const pos = scene.views(mesh).positions();
  return points.map((p) => {
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; 3 * i < pos.length; i++) {
      const d = (pos[3 * i] - p[0]) ** 2 + (pos[3 * i + 1] - p[1]) ** 2 + (pos[3 * i + 2] - p[2]) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  });
}

/** A closed path through the vertices nearest to `points` (local coordinates), traced by the SDK. */
async function loopThrough(
  store: SceneStore,
  mesh: MeshHandle,
  points: readonly V3[],
  method: "dijkstra" | "heatMethod",
): Promise<SurfacePath> {
  const scene = store.scene;
  const m = scene.matrix4(mesh);
  const pos = scene.views(mesh).positions();
  const picks: SurfacePick[] = nearestSlots(scene, mesh, points).map((slot) => {
    const [x, y, z] = [pos[3 * slot], pos[3 * slot + 1], pos[3 * slot + 2]];
    return {
      slot,
      point: [
        m[0] * x + m[4] * y + m[8] * z + m[12],
        m[1] * x + m[5] * y + m[9] * z + m[13],
        m[2] * x + m[6] * y + m[10] * z + m[14],
      ],
    };
  });
  let path = startPath(picks[0]);
  for (let k = 1; k < picks.length; k++) {
    path = extendPath(path, picks[k], await traceLeg(scene, mesh, picks[k - 1], picks[k], method));
  }
  return closePath(path, await traceLeg(scene, mesh, picks[picks.length - 1], picks[0], method));
}

/** A ring torus (major 1, minor 0.35, around y) and points once around its tube, off the mesh lines: that loop separates nothing. */
function torus(segments = 48, tubeSegments = 24) {
  const prim = generatePrimitive({ kind: "torus", majorRadius: 1, minorRadius: 0.35, segments, tubeSegments });
  const wobble = [0, 0.3, 0, -0.3, 0.2];
  const around = wobble.map((a, k): V3 => {
    const t = (k * 2 * Math.PI) / wobble.length;
    const r = 1 + 0.35 * Math.cos(t);
    return [r * Math.cos(a), 0.35 * Math.sin(t), r * Math.sin(a)];
  });
  return { positions: Float64Array.from(prim.positions), indices: prim.indices, around };
}

/** The mesh's size as the buffers hold it now, for comparing before and after. */
function geometry(scene: SceneLike, mesh: MeshHandle) {
  return { triangles: liveTriangleCount(scene.views(mesh).indices()), area: area(scene, mesh) };
}

describe.each(["local", "worker"] as const)("trim and split on a %s scene", (kind) => {
  it("trim_keeps_either_side_and_undoes_in_one_step", async () => {
    const { store, editor } = await host(kind);
    const data = sphere();
    const item = await listed(store, editor, "Ball", data.positions, data.indices);
    const path = await loopThrough(store, item.mesh, capDirections(), "heatMethod");
    const whole = area(store.scene, item.mesh);

    const inside = await trimmed(editor, item, path, "inside");
    await settle(store);
    const insideArea = area(store.scene, item.mesh);
    expect(inside.triangles).toBe(geometry(store.scene, item.mesh).triangles);
    expect(insideArea).toBeLessThan(whole / 2);
    expect(store.getSnapshot().history.canUndo).toBe(true);
    store.undo();
    await settle(store);
    expect(store.getSnapshot().history.canUndo).toBe(false);
    expect(area(store.scene, item.mesh)).toBeCloseTo(whole, 9);

    await trimmed(editor, item, path, "outside");
    await settle(store);
    const outsideArea = area(store.scene, item.mesh);
    expect(outsideArea).toBeGreaterThan(whole / 2);
    expect(insideArea + outsideArea).toBeCloseTo(whole, 4);
    store.undo();
    await settle(store);
    expect(store.getSnapshot().history.canUndo).toBe(false);
  }, 60_000);

  it("split_makes_two_meshes_in_one_step", async () => {
    const { store, editor } = await host(kind);
    const data = sphere();
    const item = await listed(store, editor, "Ball", data.positions, data.indices);
    const path = await loopThrough(store, item.mesh, capDirections(), "dijkstra");
    const whole = area(store.scene, item.mesh);
    const r = await splitUp(editor, item, path);
    await settle(store);
    expect(editor.document.getSnapshot().items.map((i) => i.name)).toEqual(["Ball", "Ball inside"]);
    const outer = area(store.scene, item.mesh);
    const inner = area(store.scene, r.inside.mesh);
    expect(inner).toBeLessThan(outer);
    expect(inner + outer).toBeCloseTo(whole, 3);
    expect(r.outsideTriangles).toBe(geometry(store.scene, item.mesh).triangles);
    expect(r.insideTriangles).toBe(geometry(store.scene, r.inside.mesh).triangles);
    store.undo();
    await settle(store);
    expect(store.getSnapshot().history.canUndo).toBe(false);
    expect(area(store.scene, item.mesh)).toBeCloseTo(whole, 9);
    expect(store.getSnapshot().meshes.has(r.inside.mesh)).toBe(false);
    store.redo();
    await settle(store);
    expect(area(store.scene, r.inside.mesh)).toBeCloseTo(inner, 9);
  }, 60_000);

  it.each(["dijkstra", "heatMethod"] as const)("a_loop_that_separates_nothing_is_refused_and_taken_back_(%s)", async (method) => {
    const { store, editor } = await host(kind);
    const t = torus();
    const item = await listed(store, editor, "Ring", t.positions, t.indices);
    const path = await loopThrough(store, item.mesh, t.around, method);
    const before = geometry(store.scene, item.mesh);
    const meshes = store.getSnapshot().meshes.size;

    for (const keep of ["inside", "outside"] as const) {
      await expect(trimmed(editor, item, path, keep)).rejects.toThrow(NO_CUT_MESSAGE);
      await settle(store);
      expect(geometry(store.scene, item.mesh)).toEqual(before);
      expect(store.getSnapshot().history.canUndo).toBe(false);
    }
    await expect(splitUp(editor, item, path)).rejects.toThrow(NO_CUT_MESSAGE);
    await settle(store);
    expect(geometry(store.scene, item.mesh)).toEqual(before);
    expect(store.getSnapshot().history.canUndo).toBe(false);
    // The copy split was filling is gone, and nothing was listed.
    expect(store.getSnapshot().meshes.size).toBe(meshes);
    expect(editor.document.getSnapshot().items.map((i) => i.name)).toEqual(["Ring"]);
  }, 60_000);
});

/** Two meshes' triangles in one. */
function merged(...parts: { positions: Float64Array; indices: Uint32Array }[]) {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const part of parts) {
    const at = positions.length / 3;
    positions.push(...part.positions);
    indices.push(...Array.from(part.indices, (v) => v + at));
  }
  return { positions: Float64Array.from(positions), indices: Uint32Array.from(indices) };
}

/** The corners of a mesh's live triangles connected to the vertex `seed` through shared vertices, and of the others. */
function partsAt(scene: SceneLike, mesh: MeshHandle, seed: number): { own: number[]; others: number[] } {
  const v = scene.views(mesh);
  const ix = v.indices();
  const parent = Array.from({ length: v.positions().length / 3 }, (_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      x = parent[x] = parent[parent[x]];
    }
    return x;
  };
  const live: number[][] = [];
  for (let k = 0; k < ix.length; k += 3) {
    const t = [ix[k], ix[k + 1], ix[k + 2]];
    if (t.some((c) => c !== 0)) {
      live.push(t);
      parent[find(t[1])] = find(t[0]);
      parent[find(t[2])] = find(t[0]);
    }
  }
  const root = find(seed);
  return {
    own: live.filter((t) => find(t[0]) === root).flat(),
    others: live.filter((t) => find(t[0]) !== root).flat(),
  };
}

/** The area of the triangles with these corners, in world units. */
function areaOfCorners(scene: SceneLike, mesh: MeshHandle, corners: number[]): number {
  const views = { positions: () => scene.views(mesh).positions(), indices: () => Uint32Array.from(corners) };
  return area({ views: () => views, matrix4: () => scene.matrix4(mesh) } as unknown as SceneLike, mesh);
}

/** The corner triples of the triangles not connected to `seed`, as text, with their vertices' positions. */
function otherPart(scene: SceneLike, mesh: MeshHandle, seed: number): string[] {
  const pos = scene.views(mesh).positions();
  const { others } = partsAt(scene, mesh, seed);
  const out: string[] = [];
  for (let k = 0; k < others.length; k += 3) {
    const corners = others.slice(k, k + 3);
    out.push(corners.map((c) => `${c}:${pos[3 * c]},${pos[3 * c + 1]},${pos[3 * c + 2]}`).join(" "));
  }
  return out.sort();
}

describe.each(["local", "worker"] as const)("a mesh with several parts on a %s scene", (kind) => {
  const bottom = (polar: number): V3[] => capDirections(polar).map((d) => [d[0], -d[1], d[2]]);
  const ball = (c: V3, r: number) => blobbySphere(c, r, 32, 16, 0);
  // Where the loop is, around which centre and how far out, and the mesh. The inside of every part at once would be
  // another part in each of these: the smaller closed one, the closed piece beside open edges, or the whole piece.
  const scenarios: { name: string; mesh: () => { positions: Float64Array; indices: Uint32Array }; centre: V3; radius: number }[] = [
    { name: "two closed balls, loop on the big one", mesh: () => merged(ball([0, 0, 0], 1), ball([3, 0, 0], 0.3)), centre: [0, 0, 0], radius: 1 },
    { name: "two closed balls, loop on the small one", mesh: () => merged(ball([0, 0, 0], 1), ball([3, 0, 0], 0.3)), centre: [3, 0, 0], radius: 0.3 },
    { name: "an open shell and a piece, loop on the shell", mesh: () => openShellWithPiece([0, 0, 0], 0.8), centre: [0, 0, 0], radius: 0.8 },
    { name: "an open shell and a piece, loop on the piece", mesh: () => openShellWithPiece([0, 0, 0], 0.8), centre: [0, 1.28, 0], radius: 0.16 },
  ];

  it.each(scenarios)("cuts only the part the loop is on: $name", async ({ mesh: make, centre, radius }) => {
    const { store, editor } = await host(kind);
    const data = make();
    const item = await listed(store, editor, "Parts", data.positions, data.indices);
    const points = bottom(0.7).map((d): V3 => [centre[0] + radius * d[0], centre[1] + radius * d[1], centre[2] + radius * d[2]]);
    const path = await loopThrough(store, item.mesh, points, "heatMethod");
    const seed = path.points[0].slot;
    const others = otherPart(store.scene, item.mesh, seed);
    expect(others.length).toBeGreaterThan(0);
    const whole = area(store.scene, item.mesh);
    const before = geometry(store.scene, item.mesh).triangles;
    const partArea = areaOfCorners(store.scene, item.mesh, partsAt(store.scene, item.mesh, seed).own);
    const sideArea: Partial<Record<"inside" | "outside", number>> = {};

    for (const keep of ["inside", "outside"] as const) {
      const r = await trimmed(editor, item, path, keep);
      await settle(store);
      expect(r.triangles).toBe(geometry(store.scene, item.mesh).triangles);
      // Every triangle of the parts the loop is not on is there, on the same vertices, in the same place.
      expect(otherPart(store.scene, item.mesh, seed).filter((t) => others.includes(t))).toHaveLength(others.length);
      sideArea[keep] = area(store.scene, item.mesh) - (whole - partArea);
      store.undo();
      await settle(store);
      expect(store.getSnapshot().history.canUndo).toBe(false);
      expect(geometry(store.scene, item.mesh).triangles).toBe(before);
      expect(otherPart(store.scene, item.mesh, seed)).toEqual(others);
    }
    // Two sides of one part, neither of them empty nor the other part.
    expect(sideArea.inside! + sideArea.outside!).toBeCloseTo(partArea, 3);
    expect(sideArea.inside).toBeGreaterThan(0.02 * partArea);
    expect(sideArea.outside).toBeGreaterThan(0.2 * partArea);

    const split = await splitUp(editor, item, path);
    await settle(store);
    const innerArea = area(store.scene, split.inside.mesh);
    expect(innerArea).toBeCloseTo(sideArea.inside!, 3);
    expect(area(store.scene, item.mesh) + innerArea).toBeCloseTo(whole, 3);
    expect(split.outsideTriangles).toBe(geometry(store.scene, item.mesh).triangles);
    expect(split.insideTriangles).toBe(geometry(store.scene, split.inside.mesh).triangles);
    expect(otherPart(store.scene, item.mesh, seed).filter((t) => others.includes(t))).toHaveLength(others.length);
    store.undo();
    await settle(store);
    expect(geometry(store.scene, item.mesh).triangles).toBe(before);
    expect(store.getSnapshot().meshes.has(split.inside.mesh)).toBe(false);
    expect(store.getSnapshot().history.canUndo).toBe(false);
  }, 60_000);

  it("a loop that separates nothing on its own part leaves the other part alone too", async () => {
    // With another part in the mesh, a loop once around a ring must not delete that part instead.
    const { store, editor } = await host(kind);
    const ring = torus();
    const data = merged(ring, ball([3, 0, 0], 0.3));
    const item = await listed(store, editor, "Ring and ball", data.positions, data.indices);
    const path = await loopThrough(store, item.mesh, ring.around, "heatMethod");
    const before = geometry(store.scene, item.mesh);
    const seed = path.points[0].slot;
    const others = otherPart(store.scene, item.mesh, seed);
    for (const keep of ["inside", "outside"] as const) {
      await expect(trimmed(editor, item, path, keep)).rejects.toThrow(NO_CUT_MESSAGE);
      await settle(store);
      expect(geometry(store.scene, item.mesh)).toEqual(before);
      expect(otherPart(store.scene, item.mesh, seed)).toEqual(others);
    }
    await expect(splitUp(editor, item, path)).rejects.toThrow(NO_CUT_MESSAGE);
    await settle(store);
    expect(geometry(store.scene, item.mesh)).toEqual(before);
    expect(store.getSnapshot().history.canUndo).toBe(false);
  }, 60_000);
});

describe("a split's copy", () => {
  it("drops the triangles that neither cut changed", () => {
    // The mesh has a dead slot 1. The loop's part is slots 0, 2 and 3: 0 is inside (gone from the mesh), 2 outside
    // (gone from the copy), 3 across (gone from both); the piece in its place in the copy has a new vertex. Slot 4
    // is another part.
    const before = [0, 1, 2, 0, 0, 0, 2, 3, 4, 4, 5, 6, 7, 8, 9];
    const after = [0, 0, 0, 0, 0, 0, 2, 3, 4, 0, 0, 0, 7, 8, 9, 4, 5, 10];
    const copied = [0, 1, 2, 2, 3, 4, 4, 5, 6, 7, 8, 9];
    const copyAfter = [0, 1, 2, 0, 0, 0, 4, 10, 6, 7, 8, 9];
    const slots = [0, 2, 3, 4];
    expect(uncutTriangles(slots, { before, after }, { before: copied, after: copyAfter })).toEqual(Uint32Array.from([3]));
    expect(uncutTriangles([], { before: [], after: [] }, { before: [], after: [] })).toEqual(new Uint32Array(0));
  });

  it("drops the vertices only they use", () => {
    // Triangle 2 shares vertex 4 with triangle 0; vertex 9 is nobody's.
    const indices = [0, 1, 4, 0, 0, 0, 4, 5, 6, 1, 2, 3];
    expect(removalOps(indices, 10, [2])).toEqual([
      { op: "removeTriangles", triangles: Uint32Array.from([2]) },
      { op: "removeVertices", vertices: Uint32Array.from([5, 6]) },
    ]);
    expect(removalOps([0, 1, 2, 2, 1, 0], 3, [1])).toEqual([{ op: "removeTriangles", triangles: Uint32Array.from([1]) }]);
    expect(removalOps(indices, 10, [])).toEqual([]);
  });

  it("holds the inside alone, with no vertex of another part", async () => {
    const { store, editor } = await host("local");
    const data = merged(blobbySphere([0, 0, 0], 1, 32, 16, 0), blobbySphere([30, 0, 0], 0.3, 32, 16, 0));
    const item = await listed(store, editor, "Parts", data.positions, data.indices);
    const points = capDirections(0.7).map((d): V3 => [30 + 0.3 * d[0], 0.3 * d[1], 0.3 * d[2]]);
    const path = await loopThrough(store, item.mesh, points, "heatMethod");
    const { inside } = await splitUp(editor, item, path);
    expect(inside.radius).toBeLessThan(0.3);
    const v = store.scene.views(inside.mesh);
    const ix = v.indices();
    const used = liveVertices(ix);
    for (const c of used) {
      expect(Math.abs(v.positions()[3 * c] - 30)).toBeLessThan(0.31);
    }
    expect(inside.triangles).toBe(liveTriangleCount(ix));
    // The other ball's vertices are gone with it: an edit may not move them.
    const other = Array.from({ length: v.positions().length / 3 }, (_, c) => c).find((c) => !used.has(c))!;
    const move = async () => store.edit(inside.mesh, [{ op: "setPositions", vertices: [other], positions: [0, 0, 0] }]);
    await expect(move()).rejects.toThrow();
  });

  it.each([
    [[0, 0, 0], 1],
    [[0.1, 0.7, -0.3], 1],
    [[10.3, -2.7, 4.1], 1],
    [[0.013, 0.2, 0.77], 0.37],
    [[-3.3, 100.1, 0.9], 3.1],
  ] as [V3, number][])("cuts a mesh in two equal halves whichever side counts as inside (at %j, scale %d)", async (at, scale) => {
    // Around the equator, along the mesh lines: the sides' areas tie up to rounding, so both cuts must round alike.
    for (const rings of [8, 16, 24]) {
      const { store, editor } = await host("local");
      const prim = generatePrimitive({ kind: "uvSphere", radius: 1, segments: 2 * rings, rings });
      const item = await listed(store, editor, "Ball", Float64Array.from(prim.positions), prim.indices);
      store.setPlacement(item.mesh, { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: at, scale: [scale, scale, scale] });
      await settle(store);
      const whole = area(store.scene, item.mesh);
      const path = await loopThrough(store, item.mesh, [[1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 0, -1]], "dijkstra");
      const r = await splitUp(editor, item, path);
      expect(r.insideTriangles).toBe(r.outsideTriangles);
      expect(area(store.scene, r.inside.mesh) / whole).toBeCloseTo(0.5, 4);
      expect(area(store.scene, item.mesh) / whole).toBeCloseTo(0.5, 4);
      // One half each: above and below the equator.
      const sideOf = (mesh: MeshHandle) => {
        const v = store.scene.views(mesh);
        const m = store.scene.matrix4(mesh);
        const p = v.positions();
        const heights = [...liveVertices(v.indices())].map((c) => m[1] * p[3 * c] + m[5] * p[3 * c + 1] + m[9] * p[3 * c + 2] + m[13] - at[1]);
        return [Math.min(...heights), Math.max(...heights)].map((h) => Math.round((10 * h) / scale) / 10);
      };
      expect([sideOf(item.mesh), sideOf(r.inside.mesh)].sort((a, b) => a[0] - b[0])).toEqual([[-1, 0], [0, 1]]);
    }
  });

  it("keeps the UVs, and follows the loop's surface over its seams", async () => {
    // A tube open at both ends whose texture wraps once around: the seam runs up it at angle 0.
    const n = 32;
    const rows = 8;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i <= rows; i++) {
      for (let j = 0; j <= n; j++) {
        const a = (2 * Math.PI * (j % n)) / n;
        positions.push(Math.cos(a), (2 * i) / rows, Math.sin(a));
        uvs.push(j / n, i / rows);
      }
    }
    const at = (i: number, j: number) => i * (n + 1) + j;
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < n; j++) {
        indices.push(at(i, j), at(i + 1, j), at(i, j + 1), at(i, j + 1), at(i + 1, j), at(i + 1, j + 1));
      }
    }
    const { store, editor } = await host("local");
    const item = editor.document.addMesh(store, {
      name: "Tube",
      positions: Float64Array.from(positions),
      indices: Uint32Array.from(indices),
      uvs: Float32Array.from(uvs),
      center: [0, 0, 0],
      radius: 1.5,
      volumeId: null,
      preset: null,
    });
    await settle(store);
    // Across the seam: a surface path runs on one island, so the corners of this one are put down by hand.
    const corner = (angle: number, height: number): V3 => [Math.cos(angle), height, Math.sin(angle)];
    const ring: V3[] = [];
    for (let k = -4; k <= 4; k++) ring.push(corner(0.1 * k, 0.6));
    for (let k = 4; k >= -4; k--) ring.push(corner(0.1 * k, 1.4));
    const leg: PathLeg = { positions: Float64Array.from(ring.flat()), normals: new Float32Array(3 * ring.length), length: 4 };
    const path: SurfacePath = { points: [{ slot: 0, point: ring[0] }], legs: [leg], closed: true };
    const whole = area(store.scene, item.mesh);
    const r = await splitUp(editor, item, path);
    const inner = area(store.scene, r.inside.mesh);
    expect(inner).toBeGreaterThan(0.5);
    expect(inner).toBeLessThan(0.7);
    expect(inner + area(store.scene, item.mesh)).toBeCloseTo(whole, 3);
    const v = store.scene.views(r.inside.mesh);
    const uv = v.uvs!()!;
    const sides = new Set([...liveVertices(v.indices())].map((c) => (uv[2 * c] < 0.5 ? "low" : "high")));
    expect([...sides].sort()).toEqual(["high", "low"]);
  });
});

describe("the demo meshes", () => {
  /** A loop around the bottom of the mesh: around `centre`, at `radius` from it. */
  const around: Record<string, { centre: V3; radius: number }> = {
    "A · blobby sphere": { centre: [0, 1, 0], radius: 1 },
    "B · rounded box": { centre: [1.05, 1, 0.1], radius: 0.55 },
    "C · open shell + piece": { centre: [-2.8, 1, 0], radius: 0.8 },
  };

  it.each(demoMeshes(false).map((d) => [d.name, d] as const))("%s: map, path, trim and split all work", async (name, demo) => {
    const { store, editor } = await host("local");
    const item = await listed(store, editor, name, demo.data.positions, demo.data.indices);
    const { centre, radius } = around[name];
    const points = capDirections(0.6).map((d): V3 => [centre[0] + radius * d[0], centre[1] - radius * d[1], centre[2] + radius * d[2]]);
    for (const method of ["dijkstra", "heatMethod"] as const) {
      const path = await loopThrough(store, item.mesh, points, method);
      expect(path.closed).toBe(true);
      expect(pathLength(path)).toBeGreaterThan(4 * 0.3 * radius);
      const report = await runGeodesicMap(store.scene, { mesh: item.mesh, sources: [path.points[0].slot, path.points[2].slot], method });
      expect(report.max).toBeGreaterThan(radius);
      // Only the demo with a floating piece has vertices out of reach.
      expect(report.unreached > 0).toBe(name.startsWith("C"));
      const v = store.scene.views(item.mesh);
      expect(isoLineSegments(v.positions(), v.indices(), store.scene.matrix4(item.mesh), report.values, autoIsoSpacing(report.max)).length).toBeGreaterThan(0);

      const whole = area(store.scene, item.mesh);
      const parts: number[] = [];
      for (const keep of ["inside", "outside"] as const) {
        await trimmed(editor, item, path, keep);
        parts.push(area(store.scene, item.mesh));
        store.undo();
        expect(store.getSnapshot().history.canUndo).toBe(false);
        expect(area(store.scene, item.mesh)).toBeCloseTo(whole, 6);
      }
      // Keeping one side keeps that side and the parts the loop is not on, so the two overlap by those.
      const other = areaOfCorners(store.scene, item.mesh, partsAt(store.scene, item.mesh, path.points[0].slot).others);
      expect(parts[0] + parts[1] - other).toBeCloseTo(whole, 2);
      const split = await splitUp(editor, item, path);
      expect(area(store.scene, item.mesh) + area(store.scene, split.inside.mesh)).toBeCloseTo(whole, 2);
      store.undo();
      expect(store.getSnapshot().meshes.has(split.inside.mesh)).toBe(false);
      expect(area(store.scene, item.mesh)).toBeCloseTo(whole, 6);
    }
  }, 60_000);
});

describe("cut or only imprinted", () => {
  it("a_mesh_far_from_its_origin_keeps_an_imprint_apart_from_a_cut", async () => {
    // f32 coordinates this far out move the area by about 1e-6 of it: an imprint must not read as a cut.
    const { store, editor } = await host("local");
    const t = torus();
    const off: V3 = [1000, 2000, -500];
    const item = await listed(store, editor, "Far", t.positions.map((x, i) => x + off[i % 3]), t.indices);
    const around = t.around.map((p): V3 => [p[0] + off[0], p[1] + off[1], p[2] + off[2]]);
    for (const method of ["dijkstra", "heatMethod"] as const) {
      const path = await loopThrough(store, item.mesh, around, method);
      await expect(trimmed(editor, item, path, "inside")).rejects.toThrow(NO_CUT_MESSAGE);
    }
  });

  it("the_smallest_cut_a_mesh_can_have_is_still_a_cut", async () => {
    for (const rings of [16, 64]) {
      const { store, editor } = await host("local");
      const prim = generatePrimitive({ kind: "uvSphere", radius: 1, segments: 2 * rings, rings });
      const item = await listed(store, editor, "Ball", Float64Array.from(prim.positions), prim.indices);
      const ix = store.scene.views(item.mesh).indices();
      const t = Math.floor(ix.length / 6) + 3;
      const before = geometry(store.scene, item.mesh);
      // Around one triangle.
      const corners = [0, 1, 2].map((k) => ix[3 * t + k]);
      let path = startPath({ slot: corners[0], point: [0, 0, 0] });
      for (const k of [1, 2]) {
        path = extendPath(path, { slot: corners[k], point: [0, 0, 0] }, await traceLeg(store.scene, item.mesh, { slot: corners[k - 1], point: [0, 0, 0] }, { slot: corners[k], point: [0, 0, 0] }, "dijkstra"));
      }
      path = closePath(path, await traceLeg(store.scene, item.mesh, { slot: corners[2], point: [0, 0, 0] }, { slot: corners[0], point: [0, 0, 0] }, "dijkstra"));
      const r = await trimmed(editor, item, path, "outside");
      expect(r.triangles).toBe(before.triangles - 1);
    }
  });

  it("an_open_sheet's_loop_near_the_border_splits_under_any_scale", async () => {
    // The inside is most of the sheet (it is the side away from the border) and the imprint adds triangles, so
    // it has no fewer than the whole sheet had: the triangle counts do not tell the cut.
    for (const scale of [0.1, 1, 10]) {
      const { store, editor } = await host("local");
      const sheet = generatePrimitive({ kind: "plane", size: 2, segments: 10 });
      const item = await listed(store, editor, "Sheet", Float64Array.from(sheet.positions), sheet.indices);
      store.setPlacement(item.mesh, { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0], scale: [scale, scale, scale] });
      await settle(store);
      const b = 0.9;
      const before = geometry(store.scene, item.mesh);
      const whole = area(store.scene, item.mesh);
      const loop = await loopThrough(store, item.mesh, [[-b, 0, -b], [b, 0, -b], [b, 0, b], [-b, 0, b]], "heatMethod");
      const r = await splitUp(editor, item, loop);
      expect(r.insideTriangles).toBeGreaterThanOrEqual(before.triangles);
      const inner = area(store.scene, r.inside.mesh);
      expect(inner).toBeGreaterThan(0.5 * whole);
      expect(inner + area(store.scene, item.mesh)).toBeCloseTo(whole, 2 + Math.round(-2 * Math.log10(scale)));
    }
  });

  it("split_works_under_a_scaled_placement", async () => {
    for (const scale of [0.1, 10]) {
      const { store, editor } = await host("local");
      const data = sphere();
      const item = await listed(store, editor, "Ball", data.positions, data.indices);
      store.setPlacement(item.mesh, { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0], scale: [scale, scale, scale] });
      await settle(store);
      const path = await loopThrough(store, item.mesh, capDirections(), "heatMethod");
      const whole = area(store.scene, item.mesh);
      const r = await splitUp(editor, item, path);
      expect(area(store.scene, item.mesh) + area(store.scene, r.inside.mesh)).toBeCloseTo(whole, 2 + Math.round(-2 * Math.log10(scale)));
      // And a loop that separates nothing is still refused there.
      const t = torus();
      const ring = await listed(store, editor, "Ring", t.positions, t.indices);
      store.setPlacement(ring.mesh, { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0], scale: [scale, scale, scale] });
      await settle(store);
      const loop = await loopThrough(store, ring.mesh, t.around, "heatMethod");
      await expect(splitUp(editor, ring, loop)).rejects.toThrow(NO_CUT_MESSAGE);
    }
  });
});

describe("geodesic map", () => {
  it("reads_the_SDK's_distances_out", async () => {
    const { scene, item } = setup();
    const sdk = scene.inspect.geodesicDistances(item.mesh, [0]);
    const report = await runGeodesicMap(scene, { mesh: item.mesh, sources: [0], method: "dijkstra" });
    expect(Array.from(report.values)).toEqual(Array.from(sdk));
    expect(report.values[0]).toBe(0);
    // Pole to pole along the edges: a little over half the circumference.
    expect(report.max).toBeGreaterThan(Math.PI * 0.99);
    expect(report.max).toBeLessThan(Math.PI * 1.1);
    expect(report.reached).toBe(482);
    expect(report.unreached).toBe(0);
    const heat = await runGeodesicMap(asyncScene(scene), { mesh: item.mesh, sources: [0], method: "heatMethod" });
    expect(Array.from(heat.values)).toEqual(Array.from(scene.inspect.geodesicDistances(item.mesh, [0], { method: "heatMethod" })));
  });

  it("more_sources_bring_every_vertex_closer", async () => {
    const { scene, item } = setup();
    const one = await runGeodesicMap(scene, { mesh: item.mesh, sources: [0], method: "dijkstra" });
    const two = await runGeodesicMap(scene, { mesh: item.mesh, sources: [0, 481], method: "dijkstra" });
    expect(two.max).toBeLessThan(one.max * 0.6);
    for (let i = 0; i < one.values.length; i++) {
      expect(two.values[i]).toBeLessThanOrEqual(one.values[i]);
    }
  });

  it("counts_vertices_no_source_reaches", async () => {
    const scene = new Scene();
    cleanups.push(() => scene.free());
    const a = sphere();
    const b = sphere([3, 0, 0]);
    const positions = new Float64Array(a.positions.length + b.positions.length);
    positions.set(a.positions);
    positions.set(b.positions, a.positions.length);
    const nv = a.positions.length / 3;
    const indices = new Uint32Array(a.indices.length + b.indices.length);
    indices.set(a.indices);
    indices.set(b.indices.map((v) => v + nv), a.indices.length);
    const mesh = scene.addMesh(positions, indices, { origin: [0, 0, 0] });
    const report = await runGeodesicMap(scene, { mesh, sources: [0], method: "dijkstra" });
    expect(report.reached).toBe(nv);
    expect(report.unreached).toBe(nv);
    expect(geodesicLegend(report, "mm").band?.label).toBe("not reached");
    expect(geodesicReadoutLines(report, "mm")[2]).toBe(`${nv} on parts no source reaches (grey)`);
  });

  it("styles_legends_and_readouts_follow_the_unit", () => {
    const mesh = { id: "m" } as unknown as MeshHandle;
    const report = {
      request: { mesh, sources: [1, 2], method: "dijkstra" as const },
      values: Float32Array.from([0, 25.4, 50.8]),
      max: 50.8,
      mean: 25.4,
      reached: 3,
      unreached: 0,
    };
    expect(geodesicOverlay(report)).toEqual({ mesh, values: report.values, map: "turbo", min: 0, max: 50.8, band: null });
    expect(geodesicOverlay({ ...report, max: 0 }).max).toBe(1);
    expect(geodesicLegend(report, "in")).toEqual({ map: "turbo", lo: "0 in", hi: "2 in", band: null });
    expect(geodesicReadoutLines(report, "in")).toEqual(["2 sources · farthest 2 in · mean 1 in", "edge graph · 3 vertices reached"]);
    expect(geodesicReadoutLines({ ...report, request: { ...report.request, method: "heatMethod" } }, "mm")[1]).toMatch(/^heat method/);
  });

  it("summaries_skip_dead_slots_and_unused_vertices", () => {
    // Vertex 3 is unused; the second triangle slot is dead.
    const s = summarizeDistances(Float32Array.from([0, 1, 2, 9]), Uint32Array.from([0, 1, 2, 0, 0, 0]));
    expect(s).toEqual({ max: 2, mean: 1, reached: 3, unreached: 0 });
  });

  it("requests_compare_by_mesh_sources_and_method", () => {
    const mesh = { id: "m" } as unknown as MeshHandle;
    const other = { id: "n" } as unknown as MeshHandle;
    const r = { mesh, sources: [1, 2], method: "dijkstra" as const };
    expect(sameGeodesicRequest(r, { ...r, sources: [1, 2] })).toBe(true);
    expect(sameGeodesicRequest(r, { ...r, sources: [2, 1] })).toBe(false);
    expect(sameGeodesicRequest(r, { ...r, method: "heatMethod" })).toBe(false);
    expect(sameGeodesicRequest(r, { ...r, mesh: other })).toBe(false);
    expect(sameGeodesicRequest(null, null)).toBe(true);
    expect(sameGeodesicRequest(r, null)).toBe(false);
    expect(geodesicRequestOf(DEFAULT_SURFACE_PATH_TOOL)).toBeNull();
    expect(
      geodesicRequestOf({ ...DEFAULT_SURFACE_PATH_TOOL, mesh, sources: [{ slot: 5, point: [0, 0, 0] }] }),
    ).toEqual({ mesh, sources: [5], method: "dijkstra" });
  });
});

describe("iso-lines", () => {
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

  it("a_round_spacing_of_about_a_tenth_and_a_cap_on_the_count", () => {
    expect(autoIsoSpacing(10)).toBe(1);
    expect(autoIsoSpacing(31)).toBe(2);
    expect(autoIsoSpacing(45)).toBe(5);
    expect(autoIsoSpacing(80)).toBe(10);
    expect(autoIsoSpacing(0.37)).toBeCloseTo(0.05, 12);
    expect(autoIsoSpacing(0)).toBe(1);
    expect(isoLevelSpacing(1, 10)).toBe(1);
    expect(isoLevelSpacing(0.001, 10)).toBe(10 / MAX_ISO_LEVELS);
    expect(isoLevelSpacing(0, 0)).toBe(1);
  });

  it("cross_each_triangle_between_its_lowest_and_highest_value", () => {
    // One triangle in the XY plane, 0 at the origin and 2 at both other corners: level 1 crosses midway.
    const positions = [0, 0, 0, 2, 0, 0, 0, 2, 0];
    const segs = isoLineSegments(positions, [0, 1, 2], identity, [0, 2, 2], 1);
    expect(Array.from(segs)).toEqual([1, 0, 0, 0, 1, 0]);
    // Levels at the corner values themselves add nothing; level 0 never draws.
    expect(isoLineSegments(positions, [0, 1, 2], identity, [0, 2, 2], 2)).toHaveLength(0);
    expect(isoLineSegments(positions, [0, 1, 2], identity, [0, 0, 0], 1)).toHaveLength(0);
    // A non-finite value (an unreached vertex) and a dead slot draw nothing.
    expect(isoLineSegments(positions, [0, 1, 2], identity, [0, Infinity, 2], 1)).toHaveLength(0);
    expect(isoLineSegments(positions, [0, 0, 0], identity, [0, 2, 2], 1)).toHaveLength(0);
    // Two levels, two segments.
    expect(isoLineSegments(positions, [0, 1, 2], identity, [0, 3, 3], 1)).toHaveLength(12);
  });

  it("map_through_the_matrix_and_draw_twice_off_the_surface", () => {
    const positions = [0, 0, 0, 2, 0, 0, 0, 2, 0];
    const moved = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 20, 30, 1];
    expect(Array.from(isoLineSegments(positions, [0, 1, 2], moved, [0, 2, 2], 1))).toEqual([11, 20, 30, 10, 21, 30]);
    // Counter-clockwise in XY: the normal is +Z.
    expect(Array.from(isoLineSegments(positions, [0, 1, 2], identity, [0, 2, 2], 1, 0.25))).toEqual([
      1, 0, 0.25, 0, 1, 0.25, 1, 0, -0.25, 0, 1, -0.25,
    ]);
  });

  it("ring_a_sphere_around_its_source", async () => {
    const { scene, item } = setup();
    const report = await runGeodesicMap(scene, { mesh: item.mesh, sources: [0], method: "heatMethod" });
    const v = scene.views(item.mesh);
    const segs = isoLineSegments(v.positions(), v.indices(), scene.matrix4(item.mesh), report.values, 1);
    expect(segs.length).toBeGreaterThan(0);
    // The unit sphere is pi from pole to pole, so there are three rings, at 1, 2 and 3 along the
    // surface from the source pole: at heights cos(1), cos(2) and cos(3).
    const heights = [Math.cos(1), Math.cos(2), Math.cos(3)];
    const seen = [0, 0, 0];
    for (let i = 1; i < segs.length; i += 3) {
      const off = heights.map((h) => Math.abs(segs[i] - h));
      const ring = off.indexOf(Math.min(...off));
      expect(off[ring]).toBeLessThan(0.08);
      seen[ring]++;
    }
    // Each ring goes once around the 32 segments: one line through every triangle it crosses.
    expect(seen.every((n) => n >= 2 * 32)).toBe(true);
  });
});
