// A list of repairs in a step the caller holds open, as a brush sends the dabs
// of a frame: the Worker runs it one operation at a time and yields in
// between, and a list that fails takes back its own work only, as the list
// call of a synchronous scene does. The engine runs in-process (sources) with
// its test-only `onChunk` hook.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type MeshHandle, type RepairOp, Scene } from "../src/node.js";
import { createSceneStore, type SceneStore } from "../src/store/index.js";
import { serveEngine } from "../src/worker/engine.js";
import { createWorkerScene, type WorkerLike, type WorkerScene } from "../src/worker/index.js";
import { settleStore } from "./harness/worker-store.js";

const N = 24;

/** A flat `N × N` grid over 4 × 4 units. */
function grid() {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      positions.push((4 * i) / (N - 1), (4 * j) / (N - 1), 0);
    }
  }
  for (let j = 0; j + 1 < N; j++) {
    for (let i = 0; i + 1 < N; i++) {
      const a = j * N + i;
      indices.push(a, a + 1, a + N + 1, a, a + N + 1, a + N);
    }
  }
  return { positions: Float64Array.from(positions), indices: Uint32Array.from(indices) };
}

const dab = (x: number, radius = 0.8): RepairOp => ({
  op: "inflate",
  center: [x, 2, 0],
  radius,
  falloff: "smooth",
  strength: 0.1,
});
const dabs = (n: number, from = 0.4): RepairOp[] => Array.from({ length: n }, (_, k) => dab(from + 0.3 * k));
/** Pulls the middle to `z` above where the stroke began. */
const pull = (z: number): RepairOp => ({
  op: "grab",
  center: [2, 2, 0],
  radius: 1,
  falloff: "smooth",
  strength: 1,
  direction: [0, 0, z],
  fromStroke: true,
});
/** Refused by the engine when it runs, not before. */
const BAD = dab(1, -1);

/** The engine in-process as a `WorkerLike`; `onChunk` sees every operation. */
class InProcessWorker implements WorkerLike {
  readonly #message: ((e: { data: unknown }) => void)[] = [];
  #deliver: ((data: unknown) => void) | undefined;

  constructor(onChunk: (chunk: { kind: string }) => void) {
    serveEngine(
      {
        post: (msg) => {
          const copy = structuredClone(msg);
          setTimeout(() => {
            for (const cb of this.#message) {
              cb({ data: copy });
            }
          });
        },
        onMessage: (cb) => {
          this.#deliver = cb;
        },
      },
      Promise.resolve(),
      { onChunk, yieldMs: 0 },
    );
  }

  postMessage(msg: unknown): void {
    const copy = structuredClone(msg);
    setTimeout(() => this.#deliver?.(copy));
  }

  addEventListener(type: "message" | "error", cb: (e: never) => void): void {
    if (type === "message") {
      this.#message.push(cb as (e: unknown) => void);
    }
  }

  terminate(): void {}
}

let scene: WorkerScene;
let store: SceneStore;
let mesh: MeshHandle;
let chunks: string[];
let onChunk: ((kind: string) => void) | undefined;

beforeEach(async () => {
  chunks = [];
  onChunk = undefined;
  scene = await createWorkerScene({
    createWorker: () =>
      new InProcessWorker(({ kind }) => {
        chunks.push(kind);
        onChunk?.(kind);
      }),
  });
  store = createSceneStore(scene);
  const g = grid();
  mesh = store.addMesh(g.positions, g.indices);
  await settleStore(store);
  chunks.length = 0;
});
afterEach(() => {
  store.dispose();
  scene.terminate();
});

/** Until the Worker answered everything, the end of a step included. */
const settle = async () => {
  await store.settleStep();
  await settleStore(store);
};
const vertices = () => Array.from(scene.views(mesh).positions());
const steps = () => ({ undo: scene.undoCount, redo: scene.redoCount });
const single = () => chunks.filter((kind) => kind === "repairOp").length;

/** The grid after these operations, each one an edit of a synchronous scene. */
function after(...ops: RepairOp[]): number[] {
  const s = new Scene();
  try {
    const g = grid();
    const m = s.addMesh(g.positions, g.indices);
    for (const op of ops) {
      s.repair(m, op);
    }
    return Array.from(s.views(m).positions());
  } finally {
    s.free();
  }
}

describe("a list of repairs in an open step", () => {
  it("runs one operation at a time, receiving what arrives in between", async () => {
    store.beginStep();
    const list = store.repair(mesh, dabs(8));
    // Sent while the list runs, so received between two of its operations.
    let asked: Promise<unknown> | undefined;
    onChunk = () => {
      asked ??= store.repair(mesh, dab(3));
    };
    expect(await list).toHaveLength(8);
    expect(single()).toBe(8);
    await asked;
    store.endStep();
    await settle();
    expect(vertices()).toEqual(after(...dabs(8), dab(3)));
    expect(steps()).toEqual({ undo: 1, redo: 0 });
    store.undo();
    await settle();
    expect(vertices()).toEqual(after());
  });

  it("takes back only its own work when it fails, and the step goes on", async () => {
    store.beginStep();
    await store.repair(mesh, dabs(3));
    const before = vertices();
    await expect(store.repair(mesh, [...dabs(4, 1), BAD, dab(2)])).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    await settle();
    expect(vertices()).toEqual(before);
    await store.repair(mesh, dab(3));
    store.endStep();
    await settle();
    expect(vertices()).toEqual(after(...dabs(3), dab(3)));
    expect(steps()).toEqual({ undo: 1, redo: 0 });
    store.undo();
    await settle();
    expect(vertices()).toEqual(after());
    store.redo();
    await settle();
    expect(vertices()).toEqual(after(...dabs(3), dab(3)));
  });

  it("leaves the stroke where it began when it fails", async () => {
    const start: RepairOp = { op: "captureStrokeState" };
    await store.repair(mesh, start);
    store.beginStep();
    await store.repair(mesh, pull(0.1));
    await expect(store.repair(mesh, [pull(0.2), BAD])).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    await store.repair(mesh, pull(0.3));
    store.endStep();
    await settle();
    expect(vertices()).toEqual(after(start, pull(0.3)));
  });

  it("leaves no step when the only list in it failed", async () => {
    store.beginStep();
    await expect(store.repair(mesh, [dab(1), BAD])).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    store.endStep();
    await settle();
    expect(vertices()).toEqual(after());
    expect(steps()).toEqual({ undo: 0, redo: 0 });
  });

  it("goes with the step when that is cancelled", async () => {
    store.beginStep();
    void store.repair(mesh, dabs(3));
    void store.repair(mesh, dabs(3, 2));
    store.cancelStep();
    await settle();
    expect(vertices()).toEqual(after());
    expect(steps()).toEqual({ undo: 0, redo: 0 });
  });

  it("keeps the redo steps when it fails before anything else was recorded", async () => {
    await store.repair(mesh, dab(1));
    store.undo();
    await settle();
    chunks.length = 0;
    store.beginStep();
    await expect(store.repair(mesh, [dab(2), BAD])).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    store.endStep();
    await settle();
    expect(single()).toBe(0);
    expect(steps()).toEqual({ undo: 0, redo: 1 });
  });
});
