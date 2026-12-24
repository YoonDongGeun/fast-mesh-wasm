// `Edits` over the real Worker engine: whatever is asked for in whatever order,
// a history list that follows the store's events matches the engine's steps.
import { afterEach, describe, expect, it } from "vitest";
import { type Edit, Edits } from "../src/editor/index.js";
import type { SceneStore } from "../src/store/index.js";
import { IDENTITY, settleStore, startWorkerStore, tetra } from "./harness/worker-store.js";

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const f of cleanup.splice(0)) {
    f();
  }
});

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What a history panel keeps: a row per commit, and how many of them are done. */
function followHistory(store: SceneStore) {
  const list = { rows: [] as string[], done: 0 };
  store.onHistory((event) => {
    if (event.type === "commit") {
      list.rows = [...list.rows.slice(0, list.done), event.meta?.label ?? "?"];
      list.done = list.rows.length;
    } else if (event.type === "undo") {
      list.done -= 1;
    } else if (event.type === "redo") {
      list.done += 1;
    } else if (event.type === "clear") {
      list.rows = [];
      list.done = 0;
    } else {
      // A cancelled edit that changed something leaves nothing to redo.
      void store.settleStep().then(() => {
        list.rows = list.rows.slice(0, list.done + store.getSnapshot().redoCount);
      });
    }
  });
  return list;
}

async function start() {
  const { store, dispose } = await startWorkerStore();
  cleanup.push(dispose);
  const edits = new Edits({ host: store });
  const mesh = store.addMesh(tetra().positions, tetra().indices);
  await settleStore(store);
  const list = followHistory(store);
  const frames = setInterval(() => store.commitFrame(), 8);
  cleanup.unshift(() => clearInterval(frames));
  return {
    store,
    edits,
    mesh,
    list,
    /** Where the engine has the mesh; each test edit puts it at the number that is its name. */
    x: () => store.scene.placement(mesh).translation[0],
    put: (x: number) => store.setPlacement(mesh, { rotation: IDENTITY, translation: [x, 0, 0] }),
    begin: (label: string): Edit => {
      const edit = edits.begin({ label });
      if (edit === null) {
        throw new Error(`${label} could not begin`);
      }
      return edit;
    },
    undo: () => edits.whenIdle(() => store.undo()),
    redo: () => edits.whenIdle(() => store.redo()),
    /** Until nothing is open, waiting or unanswered. */
    idle: async () => {
      for (let k = 0; k < 2000 && (edits.current !== null || edits.pending || store.stepPending); k++) {
        await wait(2);
        await store.settleStep();
      }
      if (edits.current !== null || edits.pending) {
        throw new Error("something still waits");
      }
      await wait(10);
    },
  };
}

/** The engine's steps are the list's rows, one for one, and the mesh is where the last done row put it. */
function expectInStep(s: Awaited<ReturnType<typeof start>>, name = ""): void {
  const { undoCount, redoCount } = s.store.getSnapshot();
  const { rows, done } = s.list;
  expect({ undoCount, redoCount, x: s.x(), rows }, name).toEqual({
    undoCount: done,
    redoCount: rows.length - done,
    x: done === 0 ? 0 : Number(rows[done - 1]),
    rows,
  });
}

describe("Edits on the Worker engine", () => {
  it("makes one step of each of three edits begun while the ones before land", async () => {
    const s = await start();
    const first = s.begin("1");
    s.put(1);
    void first.commit(wait(30));
    const second = s.begin("2");
    void second.commit(
      second.ready?.then(() => {
        s.put(2);
        return wait(10);
      }),
    );
    const third = s.begin("3");
    await third.commit(third.ready?.then(() => s.put(3)));
    await s.idle();
    expect(s.list).toEqual({ rows: ["1", "2", "3"], done: 3 });
    expectInStep(s);
    s.undo();
    s.undo();
    await s.idle();
    expect(s.list.done).toBe(1);
    expectInStep(s);
  });

  it("undoes the edit that lands, then opens the one begun after the undo was asked for", async () => {
    const s = await start();
    const first = s.begin("1");
    s.put(1);
    void first.commit(wait(20));
    expect(s.undo()).toBe(true);
    const second = s.begin("2");
    expect(s.undo()).toBe(false);
    await second.commit(second.ready?.then(() => s.put(2)));
    await s.idle();
    expect(s.list).toEqual({ rows: ["2"], done: 1 });
    expectInStep(s);
  });

  it("takes every one of three undos and two redos asked for in a row", async () => {
    const s = await start();
    for (const x of [1, 2, 3]) {
      const edit = s.begin(`${x}`);
      s.put(x);
      void edit.commit();
    }
    s.undo();
    s.undo();
    s.undo();
    s.redo();
    s.redo();
    await s.idle();
    expect(s.list).toEqual({ rows: ["1", "2", "3"], done: 2 });
    expectInStep(s);
  });

  it("leaves nothing to redo after a cancelled edit that changed something, and all of it after one that did not", async () => {
    const s = await start();
    for (const x of [1, 2]) {
      const edit = s.begin(`${x}`);
      s.put(x);
      void edit.commit();
    }
    s.undo();
    await s.idle();
    s.begin("looked").cancel();
    await s.idle();
    expect(s.list).toEqual({ rows: ["1", "2"], done: 1 });
    expectInStep(s);
    const edit = s.begin("tried");
    s.put(5);
    edit.cancel();
    await s.idle();
    expect(s.list).toEqual({ rows: ["1"], done: 1 });
    expectInStep(s);
  });

  it("keeps no row of an edit that changed nothing", async () => {
    const s = await start();
    await s.begin("nothing").commit();
    await s.idle();
    expect(s.list.rows).toEqual([]);
    expectInStep(s);
  });

  it("goes on after a restart of the Worker, which cancels the open edit", async () => {
    const s = await start();
    const lost = s.begin("1");
    s.put(1);
    const restarted = s.store.restart();
    expect(lost.signal.aborted).toBe(true);
    expect(s.edits.current).toBeNull();
    await restarted;
    const after = s.begin("2");
    s.put(2);
    await after.commit();
    await s.idle();
    expect(s.list).toEqual({ rows: ["2"], done: 1 });
    expectInStep(s);
  });

  it("goes on after the mesh it changes was removed for good", async () => {
    const s = await start();
    const edit = s.begin("1");
    s.put(1);
    s.store.removeMesh(s.mesh);
    expect(() => s.put(2)).toThrow();
    edit.cancel();
    await s.idle();
    expect(s.list.rows).toEqual([]);

    const other = s.store.addMesh(tetra(5).positions, tetra(5).indices);
    await settleStore(s.store);
    const next = s.begin("next");
    s.store.setPlacement(other, { rotation: IDENTITY, translation: [9, 0, 0] });
    await next.commit();
    expect(s.list).toEqual({ rows: ["next"], done: 1 });
    expect(s.store.getSnapshot()).toMatchObject({ undoCount: 1, redoCount: 0 });
  });

  it("holds for 60 requests in random order, 8 times over", async () => {
    const run = async (seed: number) => {
      let r = seed * 7919;
      const rnd = () => {
        r = (r * 1103515245 + 12345) % 2147483648;
        return r / 2147483648;
      };
      const s = await start();
      for (let k = 1; k <= 60; k++) {
        const p = rnd();
        if (p < 0.55) {
          const edit = s.edits.begin({ label: `${k}` });
          if (edit !== null) {
            const work = (async () => {
              await edit.ready;
              if (!edit.signal.aborted) {
                if (rnd() < 0.9) {
                  s.put(k);
                }
                await wait(rnd() * 6);
                if (rnd() < 0.1) {
                  throw new Error("failed on the way");
                }
              }
            })();
            work.catch(() => {});
            const q = rnd();
            if (q < 0.15) {
              setTimeout(() => edit.cancel(), rnd() * 8);
            } else if (q < 0.6) {
              setTimeout(() => void edit.commit(work), rnd() * 12);
            } else {
              void edit.commit(work);
            }
          }
          if (rnd() < 0.5) {
            await wait(rnd() * 5);
          }
        } else if (p < 0.8) {
          s.undo();
        } else if (p < 0.9) {
          s.redo();
        } else {
          await wait(rnd() * 10);
        }
      }
      await wait(20);
      await s.idle();
      expectInStep(s, `seed ${seed}`);
    };
    await Promise.all([1, 2, 3, 4].map(run));
    await Promise.all([5, 6, 7, 8].map(run));
  }, 60_000);
});
