// `SceneStore.onHistory` and step metadata over both hosts: sync `Scene`
// and `WorkerScene` (Node `worker_threads` harness).
import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Scene } from "../src/node.js";
import {
  createSceneStore,
  type HistoryEvent,
  type HistoryListener,
  type HistoryOperation,
  type HistoryStepMeta,
  type SceneStore,
} from "../src/store/index.js";
import { createWorkerScene, type WorkerLike, type WorkerScene } from "../src/worker/index.js";

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];

function tetra(dx = 0) {
  const positions = Float64Array.from([dx, 0, 0, dx + 1, 0, 0, dx, 1, 0, dx, 0, 1]);
  const indices = Uint32Array.from([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]);
  return { positions, indices };
}

class NodeWorker implements WorkerLike {
  readonly worker: Worker;
  readonly #message: ((e: { data: unknown }) => void)[] = [];
  readonly #error: ((e: unknown) => void)[] = [];
  hold = false;
  throwNextPost: Error | null = null;
  lastPostedRev = 0;
  readonly held: unknown[] = [];

  constructor() {
    this.worker = new Worker(new URL("./harness/node-worker.mjs", import.meta.url), {
      workerData: { serve: true },
    });
    this.worker.on("message", (data: unknown) => {
      if (this.hold && typeof data === "object" && data !== null && !("kind" in data)) {
        this.held.push(data);
        return;
      }
      this.#deliver(data);
    });
    this.worker.on("error", (e) => {
      for (const cb of this.#error) {
        cb(e);
      }
    });
  }

  #deliver(data: unknown): void {
    for (const cb of this.#message) {
      cb({ data });
    }
  }

  releaseAll(transform?: (data: unknown) => unknown): void {
    this.hold = false;
    for (const data of this.held.splice(0)) {
      this.#deliver(transform ? transform(data) : data);
    }
  }

  postMessage(msg: unknown, transfer?: Transferable[]): void {
    if (Array.isArray(msg)) {
      for (const req of msg) {
        if (typeof req === "object" && req !== null && "rev" in req && typeof req.rev === "number") {
          this.lastPostedRev = Math.max(this.lastPostedRev, req.rev);
        }
      }
    }
    if (this.throwNextPost !== null) {
      const err = this.throwNextPost;
      this.throwNextPost = null;
      throw err;
    }
    this.worker.postMessage(msg, transfer as never);
  }

  addEventListener(type: "message" | "error", cb: (e: any) => void): void {
    (type === "message" ? this.#message : this.#error).push(cb);
  }

  terminate(): void {
    void this.worker.terminate();
  }
}

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const f of cleanup.splice(0)) {
    f();
  }
});

async function makeLocal(): Promise<Scene> {
  const scene = new Scene();
  cleanup.push(() => scene.free());
  return scene;
}

async function makeWorker(): Promise<WorkerScene> {
  const scene = await createWorkerScene({ createWorker: () => new NodeWorker() });
  cleanup.push(() => scene.terminate());
  return scene;
}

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

describe.each([
  ["local", makeLocal],
  ["worker", makeWorker],
] as const)("SceneStore.onHistory (%s)", (_mode, make) => {
  async function start(): Promise<{ store: SceneStore; scene: Scene | WorkerScene; events: HistoryEvent[] }> {
    const scene = await make();
    const store = createSceneStore(scene);
    cleanup.unshift(() => store.dispose());
    const events: HistoryEvent[] = [];
    store.onHistory((e) => events.push(e));
    return { store, scene, events };
  }

  it("emits commits for standalone undoable operations and respects addMesh/removeMesh undoable flags", async () => {
    const { store, events } = await start();

    // Non-undoable addMesh emits nothing
    const a = store.addMesh(tetra(0).positions, tetra(0).indices);
    const b = store.addMesh(tetra(2).positions, tetra(2).indices, { undoable: false });
    expect(events).toEqual([]);

    // Undoable addMesh emits addMesh commit
    const c = store.addMesh(tetra(4).positions, tetra(4).indices, { undoable: true });
    expect(events).toEqual([{ type: "commit", operations: [{ kind: "addMesh", mesh: c }] }]);

    // setPlacement
    store.setPlacement(a, { rotation: IDENTITY, translation: [1, 0, 0] });
    expect(events.at(-1)).toEqual({ type: "commit", operations: [{ kind: "setPlacement", mesh: a }] });

    // edit
    const editOps = [{ op: "setPositions" as const, vertices: Uint32Array.from([0]), positions: Float64Array.from([0, 0, 0.1]) }];
    const editPromise = store.edit(a, editOps);
    expect(events.at(-1)).toMatchObject({
      type: "commit",
      operations: [{ kind: "edit", mesh: a }],
    });
    const lastEdit = events.at(-1)!;
    if (lastEdit.type === "commit" && lastEdit.operations[0].kind === "edit") {
      expect(lastEdit.operations[0].ops).toHaveLength(1);
    }
    await settle(store);
    await editPromise;

    // repair
    const repairOp = { op: "weld" as const, tolerance: 0.001 };
    const repairPromise = store.repair(a, repairOp);
    expect(events.at(-1)).toEqual({
      type: "commit",
      operations: [{ kind: "repair", mesh: a, op: repairOp }],
    });
    await settle(store);
    await repairPromise;

    // sculpt
    const sculptOp = {
      op: "smooth" as const,
      center: [0, 0, 0] as [number, number, number],
      radius: 0.5,
      strength: 0.1,
      falloff: "smooth" as const,
      cycles: 1,
    };
    const sculptPromise = store.sculpt(a, sculptOp);
    expect(events.at(-1)).toEqual({
      type: "commit",
      operations: [{ kind: "sculpt", mesh: a, op: sculptOp }],
    });
    await settle(store);
    await sculptPromise;

    // recordEntry
    store.recordEntry({ undo: () => {}, redo: () => {} });
    expect(events.at(-1)).toEqual({
      type: "commit",
      operations: [{ kind: "entry" }],
    });

    // removeMesh with undoable: false emits nothing
    const beforeNonUndoableRemove = events.length;
    store.removeMesh(b, { undoable: false });
    expect(events.length).toBe(beforeNonUndoableRemove);

    // removeMesh with undoable: true emits removeMesh commit
    store.removeMesh(c, { undoable: true });
    expect(events.at(-1)).toEqual({
      type: "commit",
      operations: [{ kind: "removeMesh", mesh: c }],
    });

    // removeMesh with default options (undoable !== false) emits removeMesh commit
    store.removeMesh(a);
    expect(events.at(-1)).toEqual({
      type: "commit",
      operations: [{ kind: "removeMesh", mesh: a }],
    });
    await settle(store);
  });

  it("emits drag commit only on active drag.end(), never on cancel() or repeated end()", async () => {
    const { store, events } = await start();
    const a = store.addMesh(tetra().positions, tetra().indices);
    await settle(store);

    // Cancelled drag emits nothing (and a subsequent end() is a no-op)
    const cancelled = store.drag(a);
    cancelled.move({ rotation: IDENTITY, translation: [1, 0, 0] });
    cancelled.cancel();
    cancelled.end();
    expect(events).toEqual([]);

    // Active drag.end() emits once; calling end() a second time does not emit again
    const committed = store.drag(a);
    committed.move({ rotation: IDENTITY, translation: [2, 0, 0] });
    expect(committed.active).toBe(true);
    committed.end();
    expect(committed.active).toBe(false);
    committed.end();
    expect(events).toEqual([{ type: "commit", operations: [{ kind: "drag", mesh: a }] }]);
    await settle(store);
  });

  it("coalesces nested steps, respects beginStep(meta) precedence, and handles empty steps and cancelStep", async () => {
    const { store, events } = await start();
    const a = store.addMesh(tetra().positions, tetra().indices);
    await settle(store);

    // Empty step without meta emits nothing
    store.beginStep();
    store.endStep();
    expect(events).toEqual([]);

    // Empty step with explicit meta emits a commit with empty operations
    const metaOnly: HistoryStepMeta = { label: "Checkpoint", detail: "Scene" };
    store.beginStep(metaOnly);
    store.endStep();
    expect(events).toEqual([{ type: "commit", operations: [], meta: { label: "Checkpoint", detail: "Scene" } }]);
    events.length = 0;

    // Nested steps: outermost meta wins over inner meta
    store.beginStep({ label: "Outer", detail: "OuterDetail" });
    store.setPlacement(a, { rotation: IDENTITY, translation: [1, 0, 0] });
    store.beginStep({ label: "Inner", detail: "InnerDetail" });
    store.recordEntry({ undo: () => {}, redo: () => {} });
    store.endStep();
    expect(events).toEqual([]); // Still inside outer step
    store.endStep();

    expect(events).toEqual([
      {
        type: "commit",
        operations: [{ kind: "setPlacement", mesh: a }, { kind: "entry" }],
        meta: { label: "Outer", detail: "OuterDetail" },
      },
    ]);
    events.length = 0;

    // Nested steps: first non-empty inner meta is used when outer had none
    store.beginStep();
    store.beginStep({ label: "FirstInner" });
    store.beginStep({ label: "SecondInner" });
    store.setPlacement(a, { rotation: IDENTITY, translation: [2, 0, 0] });
    store.endStep();
    store.endStep();
    store.endStep();
    expect(events).toEqual([
      {
        type: "commit",
        operations: [{ kind: "setPlacement", mesh: a }],
        meta: { label: "FirstInner" },
      },
    ]);
    events.length = 0;

    // cancelStep discards buffered ops across all nesting levels and emits cancel
    store.beginStep({ label: "Aborted" });
    store.beginStep();
    store.setPlacement(a, { rotation: IDENTITY, translation: [3, 0, 0] });
    store.cancelStep();
    expect(events).toEqual([{ type: "cancel" }]);

    // After cancelStep, depth is reset to 0 so standalone ops emit immediately
    store.setPlacement(a, { rotation: IDENTITY, translation: [4, 0, 0] });
    expect(events).toEqual([
      { type: "cancel" },
      { type: "commit", operations: [{ kind: "setPlacement", mesh: a }] },
    ]);
    await settle(store);
  });

  it("emits undo and redo only when history can move", async () => {
    const { store, events } = await start();
    const a = store.addMesh(tetra().positions, tetra().indices);
    await settle(store);

    // Nothing to undo or redo yet
    store.undo();
    store.redo();
    await settle(store);
    expect(events).toEqual([]);

    store.setPlacement(a, { rotation: IDENTITY, translation: [1, 0, 0] });
    await settle(store);
    expect(events).toEqual([{ type: "commit", operations: [{ kind: "setPlacement", mesh: a }] }]);

    // Undo moves once; second undo after settling is a no-op
    store.undo();
    await settle(store);
    store.undo();
    await settle(store);
    expect(events).toEqual([
      { type: "commit", operations: [{ kind: "setPlacement", mesh: a }] },
      { type: "undo" },
    ]);

    // Redo moves once; second redo after settling is a no-op
    store.redo();
    await settle(store);
    store.redo();
    await settle(store);
    expect(events).toEqual([
      { type: "commit", operations: [{ kind: "setPlacement", mesh: a }] },
      { type: "undo" },
      { type: "redo" },
    ]);
  });

  it("emits clear on clearHistory() and when history becomes empty externally", async () => {
    const { store, scene, events } = await start();
    const a = store.addMesh(tetra().positions, tetra().indices);
    await settle(store);

    // 1. Explicit store.clearHistory() emits clear once (no duplicate after settling)
    store.setPlacement(a, { rotation: IDENTITY, translation: [1, 0, 0] });
    await settle(store);
    events.length = 0;

    store.clearHistory();
    await settle(store);
    expect(events).toEqual([{ type: "clear" }]);

    // 2. Direct scene.clearHistory() transitions non-empty history -> empty and emits clear
    store.setPlacement(a, { rotation: IDENTITY, translation: [2, 0, 0] });
    await settle(store);
    events.length = 0;

    scene.clearHistory();
    await settle(store);
    expect(events).toEqual([{ type: "clear" }]);

    // 3. Budget drop to 0 transitions non-empty history -> empty and emits clear
    store.setPlacement(a, { rotation: IDENTITY, translation: [3, 0, 0] });
    await settle(store);
    events.length = 0;

    store.setHistoryBudget(0);
    await settle(store);
    expect(events).toEqual([{ type: "clear" }]);
  });

  it("isolates listener errors, supports unsubscribe, and cleans up in dispose()", async () => {
    const { store } = await start();
    const a = store.addMesh(tetra().positions, tetra().indices);
    await settle(store);

    const reported: unknown[] = [];
    const g = globalThis as { reportError?: unknown };
    const original = g.reportError;
    g.reportError = (e: unknown) => reported.push(e);

    try {
      const received: HistoryEvent[] = [];
      const bad: HistoryListener = () => {
        throw new Error("history listener boom");
      };
      const good: HistoryListener = (event) => {
        received.push(event);
      };

      const unsubBad = store.onHistory(bad);
      const unsubGood = store.onHistory(good);

      store.setPlacement(a, { rotation: IDENTITY, translation: [1, 0, 0] });
      expect(reported).toHaveLength(1);
      expect((reported[0] as Error).message).toBe("history listener boom");
      expect(received).toHaveLength(1);
      expect(received[0].type).toBe("commit");

      unsubBad();
      store.setPlacement(a, { rotation: IDENTITY, translation: [2, 0, 0] });
      expect(reported).toHaveLength(1);
      expect(received).toHaveLength(2);

      unsubGood();
      store.setPlacement(a, { rotation: IDENTITY, translation: [3, 0, 0] });
      expect(received).toHaveLength(2);

      // dispose() clears listeners and prevents further registration
      const afterDispose = vi.fn();
      store.onHistory(afterDispose);
      store.dispose();
      const unsubDisposed = store.onHistory(afterDispose);
      unsubDisposed();
      expect(afterDispose).not.toHaveBeenCalled();
    } finally {
      g.reportError = original;
    }
  });

  it("exports typed HistoryOperation union", () => {
    const op: HistoryOperation = { kind: "entry" };
    expect(op.kind).toBe("entry");
  });

  it("suppresses commit for 0-change steps when skipEmpty is true (direct scene call and store.repair)", async () => {
    const { store, events } = await start();
    const a = store.addMesh(tetra().positions, tetra().indices);
    await settle(store);
    events.length = 0;

    // Direct store.scene.* 0-change call inside skipEmpty step
    store.beginStep({ label: "NoOp", skipEmpty: true });
    await store.scene.remesh!.simplify(a, { targetTriangles: 100 });
    store.endStep();
    await store.settleStep();
    expect(events).toEqual([]);
    expect(store.getSnapshot().undoCount).toBe(0);
    expect(store.getSnapshot().redoCount).toBe(0);

    // store.repair 0-change call (ops.length > 0 internally, yet engine drops empty step)
    store.beginStep({ label: "NoOpRepair", skipEmpty: true });
    await store.repair(a, { op: "simplify", targetTriangles: 100 });
    store.endStep();
    await store.settleStep();
    expect(events).toEqual([]);
    expect(store.getSnapshot().undoCount).toBe(0);
    expect(store.getSnapshot().redoCount).toBe(0);
  });

  it("emits exactly one commit for real mutations when skipEmpty is true, tracks undoCount/redoCount, and orders commit strictly before undo", async () => {
    const { store, events } = await start();
    const a = store.addMesh(tetra().positions, tetra().indices);
    await settle(store);
    events.length = 0;

    store.beginStep({ label: "Real", skipEmpty: true });
    store.setPlacement(a, { rotation: IDENTITY, translation: [1, 0, 0] });
    store.endStep();
    await store.settleStep();

    expect(events).toEqual([
      {
        type: "commit",
        operations: [{ kind: "setPlacement", mesh: a }],
        meta: { label: "Real" },
      },
    ]);
    expect(store.getSnapshot().undoCount).toBe(1);
    expect(store.getSnapshot().redoCount).toBe(0);

    store.undo();
    await settle(store);
    expect(events.map((e) => e.type)).toEqual(["commit", "undo"]);
    expect(store.getSnapshot().undoCount).toBe(0);
    expect(store.getSnapshot().redoCount).toBe(1);

    // cancelStep only cancels the currently open step, never an already-closed pending step
    events.length = 0;
    store.beginStep({ label: "ClosedPending", skipEmpty: true });
    store.setPlacement(a, { rotation: IDENTITY, translation: [2, 0, 0] });
    store.endStep();
    store.beginStep({ label: "OpenCancelled", skipEmpty: true });
    store.cancelStep();
    await store.settleStep();
    expect(events.map((e) => e.type)).toEqual(store.mode === "local" ? ["commit", "cancel"] : ["cancel", "commit"]);
    expect(store.getSnapshot().undoCount).toBe(1);
    expect(store.getSnapshot().redoCount).toBe(0);
  });

  it("resolves settleStep cleanly if clearHistory or dispose runs while awaiting", async () => {
    const { store } = await start();
    const a = store.addMesh(tetra().positions, tetra().indices);
    await settle(store);

    store.beginStep({ label: "Cleared", skipEmpty: true });
    store.setPlacement(a, { rotation: IDENTITY, translation: [1, 0, 0] });
    store.endStep();
    const pClear = store.settleStep();
    store.clearHistory();
    await expect(pClear).resolves.toBeUndefined();

    store.beginStep({ label: "Disposed", skipEmpty: true });
    store.setPlacement(a, { rotation: IDENTITY, translation: [2, 0, 0] });
    store.endStep();
    const pDispose = store.settleStep();
    store.dispose();
    await expect(pDispose).resolves.toBeUndefined();
  });
});

describe("SceneStore.settleStep (worker postMessage failure)", () => {
  it("resolves immediately and drops pending step commits when postMessage throws while an earlier batch is in flight or idle", async () => {
    const worker = new NodeWorker();
    const scene = await createWorkerScene({ createWorker: () => worker });
    cleanup.push(() => scene.terminate());
    const store = createSceneStore(scene);
    cleanup.unshift(() => store.dispose());
    const events: HistoryEvent[] = [];
    store.onHistory((e) => events.push(e));

    const a = store.addMesh(tetra().positions, tetra().indices);
    await settle(store);
    events.length = 0;

    // Put Batch 1 in #inflight and hold its response so #lastAppliedRev stays below Batch 2's rev.
    worker.hold = true;
    store.setPlacement(a, { rotation: IDENTITY, translation: [1, 0, 0] });
    store.commitFrame();
    const batch1MaxRev = worker.lastPostedRev;
    // Wait until the worker actually replied (held in worker.held) so we know Batch 1 is in #inflight.
    await vi.waitFor(() => expect(worker.held.length).toBeGreaterThan(0));
    events.length = 0;

    // Queue Batch 2 with a skipEmpty: true step end and force postMessage to throw (DataCloneError).
    store.beginStep({ label: "FailedPost", skipEmpty: true });
    store.setPlacement(a, { rotation: IDENTITY, translation: [2, 0, 0] });
    store.endStep();
    worker.throwNextPost = new Error("DataCloneError: detached buffer");

    // Must resolve right away instead of hanging on Batch 1's rev or a future rev.
    let timedOut = false;
    await Promise.race([
      store.settleStep(),
      new Promise<void>((resolve) => {
        setTimeout(() => {
          timedOut = true;
          resolve();
        }, 500);
      }),
    ]);
    const failedStepRev = worker.lastPostedRev;
    expect(timedOut).toBe(false);
    expect(failedStepRev).toBeGreaterThan(batch1MaxRev);
    expect(events).toEqual([]);

    // Release Batch 1 with a synthetic stepsEnded for failedStepRev: must NOT emit a phantom commit
    // because #pendingStepCommits dropped failedStepRev when postMessage threw.
    worker.releaseAll((data) => ({
      ...(data as Record<string, unknown>),
      stepsEnded: [{ rev: failedStepRev, committed: true }],
    }));
    await settle(store);
    expect(events).toEqual([]);

    // Idle postMessage failure (#inflight.length === 0) also drops the pending step commit immediately.
    store.beginStep({ label: "FailedPostIdle", skipEmpty: true });
    store.setPlacement(a, { rotation: IDENTITY, translation: [3, 0, 0] });
    store.endStep();
    worker.throwNextPost = new Error("DataCloneError: idle failure");
    await store.settleStep();
    const failedIdleRev = worker.lastPostedRev;
    expect(events).toEqual([]);

    // A follow-up valid step commits normally and does not resurrect failedIdleRev either.
    worker.hold = true;
    store.beginStep({ label: "AfterFail", skipEmpty: true });
    store.setPlacement(a, { rotation: IDENTITY, translation: [4, 0, 0] });
    store.endStep();
    const afterFailPromise = store.settleStep();
    await vi.waitFor(() => expect(worker.held.length).toBeGreaterThan(0));
    worker.releaseAll((data) => {
      const r = data as { stepsEnded?: { rev: number; committed: boolean }[] };
      return {
        ...r,
        stepsEnded: [{ rev: failedIdleRev, committed: true }, ...(r.stepsEnded ?? [])],
      };
    });
    await afterFailPromise;

    expect(events).toEqual([
      {
        type: "commit",
        operations: [{ kind: "setPlacement", mesh: a }],
        meta: { label: "AfterFail" },
      },
    ]);
  });
});
