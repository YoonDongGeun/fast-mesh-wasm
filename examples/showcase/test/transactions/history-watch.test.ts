// @vitest-environment jsdom
// What tells the browser checks that History and the engine came apart, on a
// real Worker: it speaks up once when they do, and is silent otherwise.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../../src/editor-core/document/types";
import { historyMistake, installHistoryWatch } from "../../src/editor-core/history-watch";
import { HISTORY_ROWS } from "../../src/editor-core/state/editor-view";
import { ball } from "../helpers/stroke-script";
import { allDone, createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

let w: WorkerEditor;
let item: Item;
let told: string[];

beforeEach(async () => {
  w = await createWorkerEditor();
  item = w.addCube("Cube");
  await w.settle();
  told = [];
  w.editor.onDispose(installHistoryWatch(w.editor, (message) => told.push(message)));
});

afterEach(() => w.dispose());

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const at = (x: number) => ({ rotation: IDENTITY, translation: [x, 0, 0] as [number, number, number] });
const move = (x: number) => w.editor.runner.runSync({ label: "Move" }, () => w.store.setPlacement(item.mesh, at(x)));
const rename = (name: string) => w.editor.commands.rename.execute(name, item.mesh);
/** Longer than the watch waits before it looks, and looks again. */
const quiet = () => new Promise((resolve) => setTimeout(resolve, 400));

describe("the watch over History speaks up, once", () => {
  it("when the engine has a step the panel does not show", async () => {
    w.scene.setPlacement(item.mesh, at(3));
    await vi.waitFor(() => expect(told).toHaveLength(1), 3000);
    expect(told[0]).toBe("History has 0 steps done and 0 undone, the engine 1 and 0");
    move(4);
    await quiet();
    expect(told).toHaveLength(1);

    // Once they agree again, it is on the look-out for the next one.
    w.store.clearHistory();
    await quiet();
    w.scene.setPlacement(item.mesh, at(5));
    await vi.waitFor(() => expect(told).toHaveLength(2), 3000);
  });

  it("when a step was undone that the panel shows as done", async () => {
    move(1);
    await w.settle();
    w.scene.undo();
    await vi.waitFor(() => expect(told).toHaveLength(1), 3000);
    expect(told[0]).toBe("History has 1 steps done and 0 undone, the engine 0 and 1");
  });

  it("when a change went past the transactions", async () => {
    w.store.setPlacement(item.mesh, at(3));
    await vi.waitFor(() => expect(told).toHaveLength(1), 3000);
    expect(told[0]).toBe("a change was made outside of editor.transactions");
  });
});

describe("the watch over History is silent", () => {
  it("while transactions come, are undone and cancelled, and the history is cleared", async () => {
    for (let k = 0; k < 20; k++) {
      move(k);
      rename(`Cube ${k}`);
      if (k % 3 === 0) w.editor.undo();
      if (k % 5 === 0) w.editor.redo();
      if (k % 7 === 0) await quiet();
    }
    const open = w.editor.transactions.begin({ label: "Move" });
    await open?.ready;
    w.store.setPlacement(item.mesh, at(50));
    await quiet();
    open?.cancel();
    await quiet();
    w.store.clearHistory();
    move(1);
    await quiet();
    expect(told).toEqual([]);
  });

  it("when the undo memory is full, and the engine has let go of its oldest steps", async () => {
    [1, 2, 3].forEach(move);
    await w.settle();
    w.store.setHistoryBudget((w.scene.historyBytes / 3) * 3.5);
    [4, 5].forEach(move);
    await w.settle();
    expect(w.counts()).toMatchObject({ undo: 3, cursor: 5 });
    await quiet();
    expect(told).toEqual([]);
  });

  it("when what was undone is too large to be done again: its row is gone too", async () => {
    move(1);
    const { positions, indices } = ball();
    w.editor.runner.runSync({ label: "Add Mesh" }, () => w.store.addMesh(positions, indices, { undoable: true }));
    move(2);
    await w.settle();
    w.store.setHistoryBudget(10_000);
    w.editor.undo();
    w.editor.undo();
    await w.settle();
    expect(w.counts()).toEqual(allDone("Move"));
    await quiet();
    expect(told).toEqual([]);
  });

  it("past the rows the panel keeps", async () => {
    for (let k = 0; k < HISTORY_ROWS + 10; k++) {
      rename(`Cube ${k}`);
    }
    await w.settle();
    expect(w.counts()).toMatchObject({ undo: HISTORY_ROWS + 10, cursor: HISTORY_ROWS });
    // With fewer rows than it can keep, there are still more steps than rows.
    w.editor.undo();
    w.editor.undo();
    rename("Last");
    await vi.waitFor(() => expect(w.counts()).toMatchObject({ undo: HISTORY_ROWS + 9, cursor: HISTORY_ROWS - 1 }));
    expect(historyMistake(w.editor)).not.toBeNull();
    await quiet();
    expect(told).toEqual([]);
  });
});
