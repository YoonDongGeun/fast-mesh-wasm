// `TransactionManager` over the real Worker engine: whatever is asked for in whatever order,
// a history list that follows the store's events matches the engine's steps.
import { afterEach, describe, expect, it } from "vitest";
import { type Transaction, TransactionManager } from "../src/editor/index.js";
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
      // A cancelled transaction that changed something leaves nothing to redo.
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
  const transactions = new TransactionManager({ host: store });
  const mesh = store.addMesh(tetra().positions, tetra().indices);
  await settleStore(store);
  const list = followHistory(store);
  const frames = setInterval(() => store.commitFrame(), 8);
  cleanup.unshift(() => clearInterval(frames));
  const x = () => store.scene.placement(mesh).translation[0];
  /** Moves the mesh on from where it is, as most transactions do: each test transaction by the number that is its name. */
  const move = (by: number) => store.setPlacement(mesh, { rotation: IDENTITY, translation: [x() + by, 0, 0] });
  const begin = (label: string): Transaction => {
    const transaction = transactions.begin({ label });
    if (transaction === null) {
      throw new Error(`${label} could not begin`);
    }
    return transaction;
  };
  return {
    store,
    transactions,
    mesh,
    list,
    x,
    move,
    begin,
    /** A whole transaction, asked for at once: it moves the mesh when it opens. */
    ask: (by: number): Promise<void> => {
      const transaction = begin(`${by}`);
      return transaction.commit(Promise.resolve(transaction.ready).then(() => move(by)));
    },
    undo: () => transactions.whenIdle(() => store.undo()),
    redo: () => transactions.whenIdle(() => store.redo()),
    /** Until nothing is open, waiting or unanswered. */
    idle: async () => {
      for (let k = 0; k < 2000 && (transactions.current !== null || transactions.pending || store.stepPending); k++) {
        await wait(2);
        await store.settleStep();
      }
      if (transactions.current !== null || transactions.pending) {
        throw new Error("something still waits");
      }
      await wait(10);
    },
  };
}

/** The engine's steps are the list's rows, one for one, and the mesh is where the done rows moved it together. */
function expectInStep(s: Awaited<ReturnType<typeof start>>, name = ""): void {
  const { undoCount, redoCount } = s.store.getSnapshot();
  const { rows, done } = s.list;
  expect({ undoCount, redoCount, x: s.x(), rows }, name).toEqual({
    undoCount: done,
    redoCount: rows.length - done,
    x: rows.slice(0, done).reduce((sum, name) => sum + Number(name), 0),
    rows,
  });
}

describe("TransactionManager on the Worker engine", () => {
  it("makes one step of each of three transactions begun while the ones before land", async () => {
    const s = await start();
    const first = s.begin("1");
    s.move(1);
    void first.commit(wait(30));
    const second = s.begin("2");
    void second.commit(
      second.ready?.then(() => {
        s.move(2);
        return wait(10);
      }),
    );
    const third = s.begin("3");
    await third.commit(third.ready?.then(() => s.move(3)));
    await s.idle();
    expect(s.list).toEqual({ rows: ["1", "2", "3"], done: 3 });
    expectInStep(s);
    s.undo();
    s.undo();
    await s.idle();
    expect(s.list.done).toBe(1);
    expectInStep(s);
  });

  it("undoes the transaction that lands, then opens the one begun after the undo was asked for", async () => {
    const s = await start();
    const first = s.begin("1");
    s.move(1);
    void first.commit(wait(20));
    expect(s.undo()).toBe(true);
    const second = s.begin("2");
    expect(s.undo()).toBe(false);
    await second.commit(second.ready?.then(() => s.move(2)));
    await s.idle();
    expect(s.list).toEqual({ rows: ["2"], done: 1 });
    expectInStep(s);
  });

  it("starts from what an undo or a cancel left, however late the engine answers it", async () => {
    const s = await start();
    await s.ask(10);
    s.undo();
    await s.ask(3);
    expect(s.x()).toBe(3);
    expectInStep(s);

    const dropped = s.begin("20");
    s.move(20);
    dropped.cancel();
    await s.ask(4);
    expect(s.x()).toBe(7);
    expectInStep(s);
  });

  it("adds up moves asked for at once, one of them undone in between", async () => {
    const s = await start();
    void s.ask(1);
    void s.ask(2);
    void s.ask(4);
    s.undo();
    void s.ask(8);
    await s.ask(16);
    await s.idle();
    expect(s.list).toEqual({ rows: ["1", "2", "8", "16"], done: 4 });
    expect(s.x()).toBe(27);
    expectInStep(s);
  });

  it("takes every one of three undos and two redos asked for in a row", async () => {
    const s = await start();
    for (const by of [1, 2, 3]) {
      void s.ask(by);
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

  it("leaves nothing to redo after a cancelled transaction that changed something, and all of it after one that did not", async () => {
    const s = await start();
    void s.ask(1);
    void s.ask(2);
    s.undo();
    await s.idle();
    s.begin("looked").cancel();
    await s.idle();
    expect(s.list).toEqual({ rows: ["1", "2"], done: 1 });
    expectInStep(s);
    const transaction = s.begin("tried");
    s.move(5);
    transaction.cancel();
    await s.idle();
    expect(s.list).toEqual({ rows: ["1"], done: 1 });
    expectInStep(s);
  });

  it("keeps no row of a transaction that changed nothing", async () => {
    const s = await start();
    await s.begin("nothing").commit();
    await s.idle();
    expect(s.list.rows).toEqual([]);
    expectInStep(s);
  });

  it("goes on after a restart of the Worker, which cancels the open transaction", async () => {
    const s = await start();
    const lost = s.begin("1");
    s.move(1);
    const restarted = s.store.restart();
    expect(lost.signal.aborted).toBe(true);
    expect(s.transactions.current).toBeNull();
    await restarted;
    // The mesh stays where it was put, and there is no step to take it back.
    expect(s.x()).toBe(1);
    const after = s.begin("2");
    s.move(2);
    await after.commit();
    await s.idle();
    expect(s.list).toEqual({ rows: ["2"], done: 1 });
    expect(s.store.getSnapshot()).toMatchObject({ undoCount: 1, redoCount: 0 });
    expect(s.x()).toBe(3);
  });

  it("goes on after the mesh it changes was removed for good", async () => {
    const s = await start();
    const transaction = s.begin("1");
    s.move(1);
    s.store.removeMesh(s.mesh);
    expect(() => s.move(2)).toThrow();
    transaction.cancel();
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
          const transaction = s.transactions.begin({ label: `${k}` });
          if (transaction !== null) {
            const work = (async () => {
              await transaction.ready;
              if (!transaction.signal.aborted) {
                if (rnd() < 0.9) {
                  s.move(k);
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
              setTimeout(() => transaction.cancel(), rnd() * 8);
            } else if (q < 0.6) {
              setTimeout(() => void transaction.commit(work), rnd() * 12);
            } else {
              void transaction.commit(work);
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
