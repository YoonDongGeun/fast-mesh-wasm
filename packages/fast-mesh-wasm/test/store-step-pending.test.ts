// `SceneStore.stepPending`, `changePending` and what `settleStep()` waits for: the
// Worker's answer to the end or cancel of a step, an undo and a redo, and to a
// change the scene shows only then.
import { afterEach, describe, expect, it } from "vitest";
import { type MeshHandle, Scene } from "../src/node.js";
import { createSceneStore, type SceneStore } from "../src/store/index.js";
import { IDENTITY, settleStore, startWorkerStore, tetra, type WorkerStore } from "./harness/worker-store.js";

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const f of cleanup.splice(0)) {
    f();
  }
});

async function startWorker(): Promise<WorkerStore & { mesh: MeshHandle }> {
  const s = await startWorkerStore();
  cleanup.push(s.dispose);
  const mesh = s.store.addMesh(tetra().positions, tetra().indices);
  await settleStore(s.store);
  s.events.length = 0;
  return { ...s, mesh };
}

const move = (store: SceneStore, mesh: MeshHandle, x: number) =>
  store.setPlacement(mesh, { rotation: IDENTITY, translation: [x, 0, 0] });

function step(store: SceneStore, mesh: MeshHandle, x: number): void {
  store.beginStep({ label: `to ${x}`, skipEmpty: true });
  move(store, mesh, x);
  store.endStep();
}

describe("SceneStore.stepPending on a Worker scene", () => {
  it("is true from the end of a step until its answer, and settleStep() ends after the commit", async () => {
    const { store, mesh, events, worker } = await startWorker();
    expect(store.stepPending).toBe(false);
    worker().hold();
    step(store, mesh, 1);
    expect(store.stepPending).toBe(true);
    let settled = false;
    const wait = store.settleStep().then(() => {
      settled = true;
    });
    await new Promise((r) => setTimeout(r, 40));
    expect(settled).toBe(false);
    worker().release();
    await wait;
    expect(store.stepPending).toBe(false);
    expect(events.map((e) => e.type)).toEqual(["commit"]);
    expect(store.getSnapshot().undoCount).toBe(1);
  });

  it("covers a cancel, whose answer brings the new redoCount", async () => {
    const { store, mesh } = await startWorker();
    step(store, mesh, 1);
    step(store, mesh, 2);
    await store.settleStep();
    store.undo();
    await store.settleStep();
    expect(store.getSnapshot()).toMatchObject({ undoCount: 1, redoCount: 1 });

    store.beginStep({ label: "dropped", skipEmpty: true });
    move(store, mesh, 5);
    store.cancelStep();
    expect(store.stepPending).toBe(true);
    await store.settleStep();
    expect(store.stepPending).toBe(false);
    // The engine dropped its redo steps with the first change of the step.
    expect(store.getSnapshot()).toMatchObject({ undoCount: 1, redoCount: 0 });
  });

  it("covers undo and redo, so one asked right after the other sees where the first one left", async () => {
    const { store, mesh, events } = await startWorker();
    step(store, mesh, 1);
    await store.settleStep();
    events.length = 0;

    store.undo();
    expect(store.stepPending).toBe(true);
    await store.settleStep();
    expect(store.getSnapshot()).toMatchObject({ undoCount: 0, redoCount: 1 });
    store.redo();
    expect(store.stepPending).toBe(true);
    await store.settleStep();
    expect(store.getSnapshot()).toMatchObject({ undoCount: 1, redoCount: 0 });
    expect(events.map((e) => e.type)).toEqual(["undo", "redo"]);
  });

  it("does not wait for an inner step, nor for other requests", async () => {
    const { store, mesh } = await startWorker();
    store.beginStep({ label: "outer", skipEmpty: true });
    store.beginStep();
    move(store, mesh, 1);
    store.endStep();
    expect(store.stepPending).toBe(false);
    store.endStep();
    expect(store.stepPending).toBe(true);
    await store.settleStep();
    move(store, mesh, 2);
    expect(store.stepPending).toBe(false);
  });

  it("ends when the answer can no longer come: clearHistory, dispose, terminate", async () => {
    const a = await startWorker();
    a.worker().hold();
    a.store.beginStep({ label: "x", skipEmpty: true });
    move(a.store, a.mesh, 1);
    a.store.cancelStep();
    const cleared = a.store.settleStep();
    a.store.clearHistory();
    await cleared;

    const b = await startWorker();
    b.worker().hold();
    step(b.store, b.mesh, 1);
    const disposed = b.store.settleStep();
    b.store.dispose();
    await disposed;
    expect(b.store.stepPending).toBe(false);

    const c = await startWorker();
    c.worker().hold();
    step(c.store, c.mesh, 1);
    const terminated = c.store.settleStep();
    c.scene.terminate();
    await terminated;
    expect(c.store.stepPending).toBe(false);
  });

  it("forgets an open step on restart: says clear, and the next step commits as usual", async () => {
    const { store, mesh, events } = await startWorker();
    store.beginStep({ label: "lost", skipEmpty: true });
    move(store, mesh, 1);
    await store.restart();
    await settleStore(store);
    expect(events.map((e) => e.type)).toEqual(["clear"]);
    expect(store.stepPending).toBe(false);

    events.length = 0;
    step(store, mesh, 3);
    await store.settleStep();
    expect(events).toEqual([
      { type: "commit", operations: [{ kind: "setPlacement", mesh }], meta: { label: "to 3" } },
    ]);
    expect(store.getSnapshot().undoCount).toBe(1);
  });
});

describe("SceneStore.restart() while one is under way", () => {
  it("changes nothing: a step opened since the first call commits, and `clear` is sent once", async () => {
    const { store, mesh, events } = await startWorker();
    step(store, mesh, 1);
    await store.settleStep();
    events.length = 0;

    const first = store.restart();
    expect(events.map((e) => e.type)).toEqual(["clear"]);
    store.beginStep({ label: "during", skipEmpty: true });
    move(store, mesh, 2);
    const second = store.restart();
    store.endStep();
    await Promise.all([first, second, store.settleStep()]);
    await settleStore(store);
    expect(events.map((e) => e.type)).toEqual(["clear", "commit"]);
    expect(store.getSnapshot().undoCount).toBe(1);
  });
});

describe("SceneStore.changePending on a Worker scene", () => {
  const xOf = (store: SceneStore, mesh: MeshHandle) => store.scene.placement(mesh).translation[0];

  it("is true while the scene reads as before a move, an undo, a redo or a cancel", async () => {
    const { store, mesh } = await startWorker();
    expect(store.changePending).toBe(false);
    const changes: [run: () => void, before: number, after: number][] = [
      [() => step(store, mesh, 1), 0, 1],
      [() => store.undo(), 1, 0],
      [() => store.redo(), 0, 1],
      // Also a move outside any step, which settleStep() waits for all the same.
      [() => move(store, mesh, 2), 1, 2],
      [
        () => {
          store.beginStep();
          move(store, mesh, 3);
        },
        2,
        3,
      ],
      [() => store.cancelStep(), 3, 2],
    ];
    for (const [run, before, after] of changes) {
      run();
      expect([store.changePending, xOf(store, mesh)]).toEqual([true, before]);
      await store.settleStep();
      expect([store.changePending, xOf(store, mesh)]).toEqual([false, after]);
    }
  });

  it("is false for what the scene shows at once: a drag, a removal, an entry of the application, an empty step", async () => {
    const { store, mesh } = await startWorker();
    const drag = store.drag(mesh);
    drag.move({ rotation: IDENTITY, translation: [5, 0, 0] });
    drag.end();
    expect([store.changePending, xOf(store, mesh)]).toEqual([false, 5]);
    store.beginStep({ label: "Rename", skipEmpty: true });
    store.recordEntry({ undo: () => {}, redo: () => {} });
    store.endStep();
    expect([store.changePending, store.stepPending]).toEqual([false, true]);
    store.removeMesh(mesh);
    expect(store.changePending).toBe(false);
    await store.settleStep();
  });

  it("ends with the store", async () => {
    const { store, mesh, worker } = await startWorker();
    worker().hold();
    move(store, mesh, 1);
    expect(store.changePending).toBe(true);
    store.dispose();
    expect(store.changePending).toBe(false);
    worker().release();
  });
});

describe("SceneStore.stepPending on a local scene", () => {
  it("is never true: every call is answered as it is made", async () => {
    const scene = new Scene();
    cleanup.push(() => scene.free());
    const store = createSceneStore(scene);
    cleanup.unshift(() => store.dispose());
    const mesh = store.addMesh(tetra().positions, tetra().indices);
    const pending = () => [store.stepPending, store.changePending];
    step(store, mesh, 1);
    expect(pending()).toEqual([false, false]);
    store.undo();
    expect(pending()).toEqual([false, false]);
    store.redo();
    expect(pending()).toEqual([false, false]);
    store.beginStep();
    store.cancelStep();
    expect(pending()).toEqual([false, false]);
    await store.settleStep();
  });
});
