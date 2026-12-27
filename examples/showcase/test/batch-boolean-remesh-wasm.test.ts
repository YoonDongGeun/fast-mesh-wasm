import type { Editor } from "../src/editor-core";
// Real-wasm tests for #254: the multi-mesh boolean over three or more inputs
// (union all, primary minus others, intersect all; inputs kept or not) and
// the isotropic remesh, each one undo step that restores the inputs, on the
// sync `Scene`, on the demo meshes, and on a `WorkerScene` run in a Node
// worker thread.
import { Worker } from "node:worker_threads";
import { type MeshHandle, Scene, type SceneLike } from "fast-mesh-wasm";
import { createSceneStore, type SceneStore } from "fast-mesh-wasm/store";
import { createWorkerScene, type WorkerLike } from "fast-mesh-wasm/worker";
import { afterEach, describe, expect, it } from "vitest";
import type { Item } from "../src/editor-core/state/types";
import { duplicateMesh, runBatchBoolean, runIsotropicRemesh } from "../src/engine/workbench-ops";
import { selectMesh } from "../src/features/select/ux/selection";
import { batchInputs } from "../src/features/mesh-edit/ux/batch-boolean";
import { defaultTargetEdge, edgeStats } from "../src/features/mesh-edit/ux/isotropic-remesh";
import { demoMeshes } from "../src/io/demo";
import { bounds } from "../src/io/mesh-data";
import { asTransaction, createTestEditor } from "./helpers/editor-harness";

function boxGeometry(h: number, c: readonly [number, number, number]) {
  const [cx, cy, cz] = c;
  const [x0, x1, y0, y1, z0, z1] = [cx - h, cx + h, cy - h, cy + h, cz - h, cz + h];
  return {
    positions: Float64Array.from([x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1]),
    indices: Uint32Array.from([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5]),
  };
}

function addBox(
  store: SceneStore,
  editor: Editor,
  name: string,
  center: readonly [number, number, number],
  translation?: readonly [number, number, number],
): Item {
  const g = boxGeometry(1, center);
  const item = editor.document.addMesh(store, { name, ...g, center: [...center], radius: Math.sqrt(3), volumeId: null, preset: null });
  if (translation !== undefined) {
    store.setPlacement(item.mesh, { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [...translation] });
  }
  return item;
}

/** The demo meshes as the loader lists them (origin at each bounding-box centre). */
function addDemos(store: SceneStore, editor: Editor): Item[] {
  return demoMeshes(false).map((d) =>
    editor.document.addMesh(store, { name: d.name, ...d.data, ...bounds(d.data.positions), volumeId: null, preset: null }),
  );
}

function liveTriangles(scene: SceneLike, mesh: MeshHandle): number {
  const idx = scene.views(mesh).indices();
  let n = 0;
  for (let k = 0; k + 2 < idx.length; k += 3) {
    if (idx[k] !== 0 || idx[k + 1] !== 0 || idx[k + 2] !== 0) {
      n++;
    }
  }
  return n;
}

/** The mesh's enclosed world-space volume (its placement applied). */
function worldVolume(scene: SceneLike, mesh: MeshHandle): number {
  const v = scene.views(mesh);
  const p = v.positions();
  const idx = v.indices();
  const m = scene.matrix4(mesh);
  const w = (i: number): [number, number, number] => [
    m[0] * p[3 * i] + m[4] * p[3 * i + 1] + m[8] * p[3 * i + 2] + m[12],
    m[1] * p[3 * i] + m[5] * p[3 * i + 1] + m[9] * p[3 * i + 2] + m[13],
    m[2] * p[3 * i] + m[6] * p[3 * i + 1] + m[10] * p[3 * i + 2] + m[14],
  ];
  let vol6 = 0;
  for (let k = 0; k + 2 < idx.length; k += 3) {
    if (idx[k] === 0 && idx[k + 1] === 0 && idx[k + 2] === 0) {
      continue;
    }
    const [ax, ay, az] = w(idx[k]);
    const [bx, by, bz] = w(idx[k + 1]);
    const [cx, cy, cz] = w(idx[k + 2]);
    vol6 += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  return vol6 / 6;
}

/** Every input's world volume and triangle count, to compare after undo. */
function shapes(scene: SceneLike, items: readonly Item[]): [number, number][] {
  return items.map((i) => [Number(worldVolume(scene, i.mesh).toFixed(6)), liveTriangles(scene, i.mesh)]);
}

/** The demo meshes take about a second each run; allow for a loaded machine. */
const DEMO_TIMEOUT_MS = 60_000;

const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()?.();
  }
});

function syncSetup(): { scene: Scene; store: SceneStore; editor: Editor } {
  const scene = new Scene();
  const store = createSceneStore(scene);
  const { editor } = createTestEditor({ store });
  cleanups.push(() => {
    editor.dispose();
    store.dispose();
    scene.free();
  });
  return { scene, store, editor };
}

/**
 * A, B and C: unit-half boxes at the origin, at +x and (by placement) at +y.
 * Union 16, A minus the others 2, intersection 2.
 */
function threeBoxes(store: SceneStore, editor: Editor): Item[] {
  return [
    addBox(store, editor, "A", [0, 0, 0]),
    addBox(store, editor, "B", [1, 0, 0]),
    addBox(store, editor, "C", [0, 0, 0], [0, 1, 0]),
  ];
}

/** The multi-mesh boolean as its button runs it: inside one transaction. */
function runBatch(
  editor: Editor,
  params: Omit<Parameters<typeof runBatchBoolean>[0], "store" | "app">,
): ReturnType<typeof runBatchBoolean> {
  return asTransaction(editor, () => runBatchBoolean({ store: editor.store, app: editor.document, ...params }));
}

/** Shift-clicks `items` in order, so the first is the primary. */
function shiftSelect(store: SceneStore, editor: Editor, items: readonly Item[]): void {
  items.forEach((it, i) => selectMesh(editor.document, (m) => store.select(m), store.getSnapshot().selection, it.mesh, i > 0));
}

describe("multi-mesh boolean (sync Scene)", () => {
  it("reads three shift-clicked meshes as its inputs, primary first", () => {
    const { store, editor } = syncSetup();
    const [a, b, c] = threeBoxes(store, editor);
    shiftSelect(store, editor, [b, c, a]);
    expect(batchInputs(editor.document.getSnapshot().multi, store.getSnapshot().selection, editor.document.getSnapshot().items)).toEqual([b, c, a]);
  });

  it("keeps the inputs: the result fills a new mesh in one undo step", async () => {
    const { scene, store, editor } = syncSetup();
    const inputs = threeBoxes(store, editor);
    const before = shapes(scene, inputs);
    for (const [op, volume] of [
      ["union", 16],
      ["subtract", 2],
      ["intersect", 2],
    ] as const) {
      const count = editor.document.getSnapshot().items.length;
      const r = await runBatch(editor, { inputs, op, keepInputs: true });
      expect(editor.document.getSnapshot().items.length).toBe(count + 1);
      expect(editor.document.getSnapshot().items.at(-1)?.mesh).toBe(r.mesh);
      expect(r.name).toBe(`A ${op === "union" ? "union" : op === "subtract" ? "difference" : "intersection"} +2`);
      expect(store.getSnapshot().selection).toBe(r.mesh);
      expect(editor.document.getSnapshot().multi).toEqual([r.mesh]);
      expect(worldVolume(scene, r.mesh)).toBeCloseTo(volume, 4);
      expect(liveTriangles(scene, r.mesh)).toBe(r.triangles);
      expect(shapes(scene, inputs)).toEqual(before);
    }
    // One undo removes the last result only (#269); redo brings it back.
    const all = editor.document.getSnapshot().items;
    const last = all.at(-1)!;
    store.undo();
    expect(editor.document.getSnapshot().items).toEqual(all.slice(0, -1));
    expect(scene.has(last.mesh)).toBe(false);
    expect(liveTriangles(scene, editor.document.getSnapshot().items.at(-1)!.mesh)).toBeGreaterThan(0);
    store.redo();
    expect(editor.document.getSnapshot().items).toEqual(all);
    expect(worldVolume(scene, last.mesh)).toBeCloseTo(2, 4);
    expect(shapes(scene, inputs)).toEqual(before);
  });

  it("removes the inputs: the primary takes the result, the others go, and one undo restores all three", async () => {
    const { scene, store, editor } = syncSetup();
    // The primary is placed, so the result maps into its local frame.
    const a = addBox(store, editor, "A", [5, 0, 0], [-5, 0, 0]);
    const b = addBox(store, editor, "B", [1, 0, 0]);
    const c = addBox(store, editor, "C", [0, 0, 0], [0, 1, 0]);
    const inputs = [a, b, c];
    const before = shapes(scene, inputs);
    const placementBefore = scene.placement(a.mesh);

    const r = await runBatch(editor, { inputs, op: "subtract", keepInputs: false });
    expect(r.mesh).toBe(a.mesh);
    expect(r.name).toBe("A");
    expect(editor.document.getSnapshot().items).toEqual([a]);
    expect(worldVolume(scene, a.mesh)).toBeCloseTo(2, 4);
    expect(scene.placement(a.mesh)).toEqual(placementBefore);
    expect([scene.has(b.mesh), scene.has(c.mesh)]).toEqual([false, false]);
    expect(store.getSnapshot().selection).toBe(a.mesh);

    store.undo();
    expect(editor.document.getSnapshot().items).toEqual(inputs);
    expect(shapes(scene, inputs)).toEqual(before);
    // Only the boolean was undone: the placements before it still stand.
    expect(scene.placement(c.mesh).translation).toEqual([0, 1, 0]);
    store.redo();
    expect(worldVolume(scene, a.mesh)).toBeCloseTo(2, 4);
    expect(editor.document.getSnapshot().items).toEqual([a]);
  });

  it("changes nothing when the result is empty", async () => {
    const { scene, store, editor } = syncSetup();
    const inputs = [addBox(store, editor, "A", [0, 0, 0]), addBox(store, editor, "B", [1, 0, 0]), addBox(store, editor, "Far", [9, 0, 0])];
    const before = shapes(scene, inputs);
    await expect(runBatch(editor, { inputs, op: "intersect", keepInputs: false })).rejects.toThrow(/do not all overlap/);
    expect(shapes(scene, inputs)).toEqual(before);
    expect(editor.document.getSnapshot().items.length).toBe(3);
  });

  it("combines the demo meshes (A, B and a moved copy of A) and undo restores them", async () => {
    const { scene, store, editor } = syncSetup();
    const [a, b] = addDemos(store, editor);
    const copy = duplicateMesh(store, editor.document, a);
    store.setPlacement(copy.mesh, { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0.6, 0.5, 0.3] });
    const inputs = [a, b, copy];
    const before = shapes(scene, inputs);
    const volumes = before.map(([v]) => v);

    const union = await runBatch(editor, { inputs, op: "union", keepInputs: false });
    const unionVolume = worldVolume(scene, union.mesh);
    expect(unionVolume).toBeGreaterThan(Math.max(...volumes));
    expect(unionVolume).toBeLessThan(volumes.reduce((s, v) => s + v, 0));
    store.undo();
    expect(shapes(scene, inputs)).toEqual(before);

    const diff = await runBatch(editor, { inputs, op: "subtract", keepInputs: true });
    expect(worldVolume(scene, diff.mesh)).toBeLessThan(volumes[0]);
    const inter = await runBatch(editor, { inputs, op: "intersect", keepInputs: true });
    expect(worldVolume(scene, inter.mesh)).toBeGreaterThan(0);
    expect(worldVolume(scene, inter.mesh)).toBeLessThan(Math.min(...volumes));
    expect(shapes(scene, inputs)).toEqual(before);
  }, DEMO_TIMEOUT_MS);

  it("takes an open demo mesh through a voxel backend", async () => {
    const { scene, store, editor } = syncSetup();
    const inputs = addDemos(store, editor);
    // The exact boolean needs closed inputs; C is an open shell.
    await expect(runBatch(editor, { inputs, op: "union", keepInputs: true })).rejects.toThrow(/closed/);
    expect(editor.document.getSnapshot().items.length).toBe(3);
    const r = await runBatch(editor, { inputs, op: "union", keepInputs: true, method: "bvhSdf" });
    expect(r.triangles).toBeGreaterThan(0);
    expect(liveTriangles(scene, r.mesh)).toBe(r.triangles);
  }, DEMO_TIMEOUT_MS);
});

describe("isotropic remesh (sync Scene)", () => {
  it("remeshes a demo mesh at its mean edge length in one undo step", async () => {
    const { scene, store, editor } = syncSetup();
    const [, b] = addDemos(store, editor);
    const v = scene.views(b.mesh);
    const stats = edgeStats(v.positions(), v.indices());
    expect(stats.triangles).toBe(liveTriangles(scene, b.mesh));
    const volume = worldVolume(scene, b.mesh);

    const target = defaultTargetEdge(stats.meanEdge) * 0.75;
    const r = await runIsotropicRemesh({
      store,
      mesh: b.mesh,
      options: { targetEdgeLength: target, iterations: 4, lockBoundaries: true, lockCreases: true, creaseAngleDeg: 35 },
    });
    expect(r.initialTriangles).toBe(stats.triangles);
    expect(r.finalTriangles).toBe(liveTriangles(scene, b.mesh));
    expect(r.finalTriangles).toBeGreaterThan(stats.triangles);
    expect(r.iterationsRun).toBe(4);
    const after = scene.views(b.mesh);
    // Isotropic: the mean edge moves toward the target.
    expect(Math.abs(edgeStats(after.positions(), after.indices()).meanEdge - target)).toBeLessThan(
      Math.abs(stats.meanEdge - target),
    );
    expect(worldVolume(scene, b.mesh)).toBeCloseTo(volume, 2);

    store.undo();
    expect(liveTriangles(scene, b.mesh)).toBe(stats.triangles);
    expect(worldVolume(scene, b.mesh)).toBeCloseTo(volume, 6);
  }, DEMO_TIMEOUT_MS);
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

describe("multi-mesh boolean and isotropic remesh (WorkerScene)", () => {
  async function workerSetup(): Promise<{ store: SceneStore; editor: Editor }> {
    const scene = await createWorkerScene({ createWorker: () => new NodeWorker() });
    const store = createSceneStore(scene);
    const { editor } = createTestEditor({ store });
    cleanups.push(() => {
      editor.dispose();
      store.dispose();
      scene.terminate();
    });
    return { store, editor };
  }

  it("runs both off the main thread, each one undo step", async () => {
    const { store, editor } = await workerSetup();
    expect(store.mode).toBe("worker");
    const scene = store.scene;
    const inputs = threeBoxes(store, editor);
    await settle(store);
    const before = shapes(scene, inputs);

    const kept = await runBatch(editor, { inputs, op: "union", keepInputs: true });
    await settle(store);
    expect(worldVolume(scene, kept.mesh)).toBeCloseTo(16, 4);
    expect(editor.document.getSnapshot().items.find((i) => i.mesh === kept.mesh)?.triangles).toBe(kept.triangles);
    store.undo();
    await settle(store);
    expect(store.getSnapshot().meshes.has(kept.mesh)).toBe(false);
    expect(editor.document.getSnapshot().items).toEqual(inputs);

    const r = await runBatch(editor, { inputs, op: "intersect", keepInputs: false });
    await settle(store);
    expect(worldVolume(scene, r.mesh)).toBeCloseTo(2, 4);
    expect(editor.document.getSnapshot().items).toEqual([inputs[0]]);
    store.undo();
    await settle(store);
    expect(editor.document.getSnapshot().items).toEqual(inputs);
    expect(shapes(scene, inputs)).toEqual(before);

    const remesh = await runIsotropicRemesh({ store, mesh: inputs[0].mesh, options: { targetEdgeLength: 0.5 } });
    await settle(store);
    expect(remesh.initialTriangles).toBe(12);
    expect(liveTriangles(scene, inputs[0].mesh)).toBe(remesh.finalTriangles);
    expect(remesh.finalTriangles).toBeGreaterThan(12);
    store.undo();
    await settle(store);
    expect(shapes(scene, inputs)).toEqual(before);
  }, 60_000);
});
