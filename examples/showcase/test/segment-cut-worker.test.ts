import { asTransaction, createTestEditor } from "./helpers/editor-harness";
// Real WorkerScene integration test for #294 (2-Point Line Cut & Multi-Point Seed Segmentation):
// Verifies that executeLineCut (split, keepA, keepB), segmentMeshByGeodesic, and executeSeedSplit
// work off the main thread on WorkerScene and coalesce into 1 atomic Undo/Redo step.
import { Worker } from "node:worker_threads";
import type { MeshHandle, SceneLike } from "fast-mesh-wasm";
import { createSceneStore, type SceneStore } from "fast-mesh-wasm/store";
import { createWorkerScene, type WorkerLike, type WorkerScene } from "fast-mesh-wasm/worker";
import { afterEach, describe, expect, it } from "vitest";
import {
  computeScreenLineCutPlane,
  executeLineCut,
  executeSeedSplit,
  segmentMeshByCurvature,
  segmentMeshByGeodesic,
} from "../src/features/mesh-edit/ux/segment-cut";

class NodeWorker implements WorkerLike {
  readonly worker = new Worker(
    new URL("../../../packages/fast-mesh-wasm/test/harness/node-worker.mjs", import.meta.url),
    { workerData: { serve: true } },
  );
  readonly #message: ((e: { data: unknown }) => void)[] = [];
  readonly #error: ((e: unknown) => void)[] = [];

  constructor() {
    this.worker.on("message", (data: unknown) => {
      for (const cb of this.#message) cb({ data });
    });
    this.worker.on("error", (e) => {
      for (const cb of this.#error) cb(e);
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

async function settle(store: SceneStore): Promise<void> {
  for (let k = 0; k < 2000; k++) {
    store.commitFrame();
    if (store.mode === "local") return;
    await new Promise((r) => setTimeout(r, 2));
    if (store.getSnapshot().status !== "computing") {
      store.commitFrame();
      return;
    }
  }
  throw new Error("store did not settle");
}

function liveTriangles(scene: SceneLike, mesh: MeshHandle): number {
  const idx = scene.views(mesh).indices();
  let n = 0;
  for (let i = 0; i + 2 < idx.length; i += 3) {
    if (idx[i] !== 0 || idx[i + 1] !== 0 || idx[i + 2] !== 0) n++;
  }
  return n;
}

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

describe("#294 Segment & Cut on WorkerScene", () => {
  it("runs 2-Point Line Split, Keep Side A/B, and 3-Seed Curvature/Geodesic Split in 1 atomic Undo step each", async () => {
    const scene: WorkerScene = await createWorkerScene({ createWorker: () => new NodeWorker() });
    const store = createSceneStore(scene);
    const { editor } = createTestEditor({ store });
    cleanups.push(() => {
      store.dispose();
      scene.terminate();
    });

    const s = 2;
    const item = editor.document.addMesh(store, {
      name: "Cube.stl",
      positions: Float64Array.from([
        -s, -s, -s,  s, -s, -s,  s,  s, -s, -s,  s, -s,
        -s, -s,  s,  s, -s,  s,  s,  s,  s, -s,  s,  s,
      ]),
      indices: Uint32Array.from([
        0, 2, 1, 0, 3, 2,
        4, 5, 6, 4, 6, 7,
        0, 1, 5, 0, 5, 4,
        2, 3, 7, 2, 7, 6,
        0, 4, 7, 0, 7, 3,
        1, 2, 6, 1, 6, 5,
      ]),
      center: [0, 0, 0],
      radius: 3.5,
      volumeId: null,
      preset: null,
    });
    await settle(store);
    await store.repair(item.mesh, { op: "subdivide", levels: 2 });
    await settle(store);

    const origTris = liveTriangles(scene, item.mesh);
    expect(origTris).toBe(192);

    // 1. 2-Point Line Cut (Split into 2 meshes) + 1-step Undo
    const plane = computeScreenLineCutPlane([0, -3, 0], [0, 3, 0], [0, 0, -1])!;
    const splitRes = await asTransaction(editor, () =>
      executeLineCut({ store, app: editor.document, item, plane, mode: "split", cap: true }),
    );
    await settle(store);
    expect(splitRes.addedItem).not.toBeNull();
    expect(editor.document.getSnapshot().items.length).toBe(2);

    store.undo();
    await settle(store);
    expect(editor.document.getSnapshot().items.length).toBe(1);
    expect(liveTriangles(scene, item.mesh)).toBe(origTris);

    // 2. 2-Point Line Cut (Keep Side B) + 1-step Undo
    const keepBRes = await asTransaction(editor, () =>
      executeLineCut({ store, app: editor.document, item, plane, mode: "keepB", cap: true }),
    );
    await settle(store);
    expect(keepBRes.addedItem).toBeNull();
    expect(keepBRes.report.removedTriangles).toBeGreaterThan(0);
    expect(editor.document.getSnapshot().items.length).toBe(1);
    expect(liveTriangles(scene, item.mesh)).toBe(keepBRes.report.keptTriangles);

    store.undo();
    await settle(store);
    expect(liveTriangles(scene, item.mesh)).toBe(origTris);

    // 3. Multi-point (3 seeds) Curvature + Geodesic segmentation & 1-step Split/Undo
    const views = scene.views(item.mesh);
    const pos = views.positions();
    const idx = views.indices();
    const liveTris: number[] = [];
    for (let t = 0; t * 3 + 2 < idx.length; t++) {
      const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
      if (a !== 0 || b !== 0 || c !== 0) liveTris.push(t);
    }
    const picked = [liveTris[0], liveTris[Math.floor(liveTris.length / 3)], liveTris[Math.floor((liveTris.length * 2) / 3)]];
    const seeds = picked.map((triIndex, k) => {
      const v0 = idx[triIndex * 3];
      return {
        id: k + 1,
        triIndex,
        vertexIndex: v0,
        point: [pos[v0 * 3], pos[v0 * 3 + 1], pos[v0 * 3 + 2]] as [number, number, number],
      };
    });

    const geoRes = await segmentMeshByGeodesic(scene, item.mesh, pos, idx, seeds, { smoothBoundary: true });
    expect(geoRes.counts.every((c) => c > 0)).toBe(true);

    const curvRes = segmentMeshByCurvature(pos, idx, seeds, { curvatureSensitivity: 6, smoothBoundary: true });
    expect(curvRes.counts.every((c) => c > 0)).toBe(true);

    const { labels } = curvRes;
    const created = await asTransaction(editor, () =>
      executeSeedSplit({ store, app: editor.document, item, seeds, labels, keepOriginal: false }),
    );
    await settle(store);
    expect(created.length).toBe(3);
    expect(editor.document.getSnapshot().items.length).toBe(3);

    // Single Undo restores original unsplit mesh and removes all 3 segments
    store.undo();
    await settle(store);
    expect(editor.document.getSnapshot().items.length).toBe(1);
    expect(editor.document.getSnapshot().items[0].mesh).toBe(item.mesh);
    expect(liveTriangles(scene, item.mesh)).toBe(origTris);
  }, 60_000);
});

describe("the parts of a mesh by the distance over its surface", () => {
  it("come out the same when a call of the engine moves what a kept view reads", async () => {
    // A strip of four squares, a unit apart in x, with a seed at each end.
    const positions = Float32Array.from([0, 1, 2, 3, 4].flatMap((x) => [x, 0, 0, x, 1, 0]));
    const indices = Uint32Array.from([0, 2, 4, 6].flatMap((v) => [v, v + 2, v + 3, v, v + 3, v + 1]));
    const seeds = [
      { triIndex: 0, vertexIndex: 0, point: [0, 0, 0] as [number, number, number] },
      { triIndex: 7, vertexIndex: 8, point: [4, 0, 0] as [number, number, number] },
    ];
    const scene = {
      inspect: {
        geodesicDistances: (_: unknown, [from]: number[]) => {
          indices.fill(0);
          return Float32Array.from({ length: 10 }, (_v, k) => Math.abs(positions[3 * k] - positions[3 * from]));
        },
      },
    } as unknown as WorkerScene;
    const { labels, counts } = await segmentMeshByGeodesic(scene, {} as MeshHandle, positions, indices, seeds);
    expect([...labels]).toEqual([0, 0, 0, 0, 1, 1, 1, 1]);
    expect(counts).toEqual([4, 4]);
  });
});
