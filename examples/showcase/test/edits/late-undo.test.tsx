// @vitest-environment jsdom
// The engine answers an undo a little later, and as late as it is busy. What
// the user changes meanwhile comes after that undo: names, colours, locks and
// groups end as if they had waited for it, and so do their undo and redo.
// The History bar goes to the row clicked last, however fast the clicks come.
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Item } from "../../src/editor-core/document/editor-document";
import { HistoryBar } from "../../src/shell/ui/HistoryBar";
import { mountPanel, type Panel } from "../helpers/one-edit";
import { createWorkerEditor, placementX, type WorkerEditor } from "../helpers/worker-editor";

let w: WorkerEditor;
let a: Item;
let b: Item;
let c: Item;
let d: Item;

beforeEach(async () => {
  w = await createWorkerEditor();
  [a, b, c, d] = ["A", "B", "C", "D"].map((name, k) => w.addCube(name, 1, [4 * k, 0, 0]));
  await w.settle();
});

afterEach(() => w.dispose());

const item = (of: Item) => w.editor.document.itemOf(of.mesh)!;
const groups = () => w.editor.document.getSnapshot().meshGroups.map((g) => [g.name, ...g.members.map((m) => item({ mesh: m } as Item).name)]);
const scene = () => w.editor.commands.scene;

/** Does `first`, undoes it, and does `second` before the undo is answered. */
async function undoneThen(first: () => unknown, second: () => unknown): Promise<void> {
  first();
  await w.settle();
  w.editor.undo();
  expect(w.store.stepPending).toBe(true);
  second();
  await w.settle();
  expect(w.counts()).toMatchObject({ undo: 1, redo: 0, cursor: 1 });
}

async function undoRedo(read: () => unknown): Promise<unknown[]> {
  const seen: unknown[] = [read()];
  w.editor.undo();
  await w.settle();
  seen.push(read());
  w.editor.redo();
  await w.settle();
  seen.push(read());
  return seen;
}

describe("right after an undo, before the engine has answered it", () => {
  it("a name", async () => {
    await undoneThen(
      () => scene().rename.execute("second", a.mesh),
      () => scene().rename.execute("third", a.mesh),
    );
    expect(await undoRedo(() => item(a).name)).toEqual(["third", "A", "third"]);
  });

  it("a colour, and the shading", async () => {
    const start = item(a).color;
    await undoneThen(
      () => scene().setColor.execute(0x111111, a.mesh),
      () => scene().setColor.execute(0x222222, a.mesh),
    );
    expect(await undoRedo(() => item(a).color)).toEqual([0x222222, start, 0x222222]);
    w.editor.undo();
    await w.settle();
    await undoneThen(
      () => scene().setShadingOverride.execute("flat", a.mesh),
      () => scene().setShadingOverride.execute("matcap", a.mesh),
    );
    expect(await undoRedo(() => item(a).shadingOverride)).toEqual(["matcap", null, "matcap"]);
  });

  it("the locks of meshes, one of them locked by what was undone", async () => {
    await undoneThen(
      () => scene().setLocked.execute(true, [a.mesh]),
      () => scene().setLocked.execute(true, [a.mesh, b.mesh]),
    );
    const locks = () => [a, b].map((i) => item(i).locked ?? false);
    expect(await undoRedo(locks)).toEqual([
      [true, true],
      [false, false],
      [true, true],
    ]);
  });

  it("a new group", async () => {
    await undoneThen(
      () => scene().createGroup.execute("G1", [a.mesh, b.mesh]),
      () => scene().createGroup.execute("G2", [c.mesh]),
    );
    expect(await undoRedo(groups)).toEqual([[["G2", "C"]], [], [["G2", "C"]]]);
  });

  it("the meshes of a group", async () => {
    w.editor.document.createGroup("G", [a.mesh, b.mesh]);
    const { id } = w.editor.document.getSnapshot().meshGroups[0];
    await undoneThen(
      () => scene().addToGroup.execute(id, [c.mesh]),
      () => scene().addToGroup.execute(id, [d.mesh]),
    );
    expect(await undoRedo(groups)).toEqual([[["G", "A", "B", "D"]], [["G", "A", "B"]], [["G", "A", "B", "D"]]]);
  });

  it("a group renamed, then dissolved", async () => {
    w.editor.document.createGroup("G", [a.mesh]);
    const { id } = w.editor.document.getSnapshot().meshGroups[0];
    await undoneThen(
      () => scene().renameGroup.execute(id, "H"),
      () => scene().removeGroup.execute(id),
    );
    expect(await undoRedo(groups)).toEqual([[], [["G", "A"]], []]);
  });
});

describe("undoing a change of a group", () => {
  it("leaves its colouring as it is now: that is no undo step", async () => {
    const { document } = w.editor;
    document.createGroup("G", [a.mesh, b.mesh]);
    const { id } = document.getSnapshot().meshGroups[0];
    const state = () => document.getSnapshot().meshGroups.map((g) => [g.name, g.members.length, g.colored]);
    scene().renameGroup.execute(id, "H");
    scene().addToGroup.execute(id, [c.mesh]);
    await w.settle();
    document.setGroupColored(id, true);
    w.editor.undo();
    await w.settle();
    expect(state()).toEqual([["H", 2, true]]);
    w.editor.undo();
    await w.settle();
    expect(state()).toEqual([["G", 2, true]]);
    document.setGroupColored(id, false);
    w.editor.redo();
    await w.settle();
    expect(state()).toEqual([["H", 2, false]]);
  });
});

describe("the History bar", () => {
  let bar: Panel;
  const row = (n: number) => bar.host.querySelector<HTMLButtonElement>(`[data-history-step="${n}"]`)!;
  const settle = () => act(async () => w.settle());

  beforeEach(async () => {
    for (let k = 1; k <= 5; k++) {
      w.editor.runner.runSync({ label: `Move ${k}` }, () => {
        w.store.setPlacement(a.mesh, { translation: [10 * k, 0, 0], rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1] });
      });
    }
    await w.settle();
    w.editor.view.setHistoryOpen(true);
    bar = await mountPanel(w, <HistoryBar />);
  });
  afterEach(() => bar.close());

  it.each([
    ["a double click", [3, 3], 3],
    ["another row, further back", [3, 1], 1],
    ["one on the way", [1, 4], 4],
    ["there and back", [1, 5, 2], 2],
  ])("ends at the row clicked last: %s", async (_name, clicks, end) => {
    await act(async () => clicks.forEach((n) => row(n).click()));
    await settle();
    expect(w.counts()).toMatchObject({ cursor: end, undo: end });
    expect(placementX(w.store, a.mesh)).toBe(10 * end);
  });

  it("leaves alone what the user does while it goes", async () => {
    await act(async () => {
      row(1).click();
      w.editor.runner.runSync({ label: "Move 6" }, () => {
        w.store.setPlacement(a.mesh, { translation: [60, 0, 0], rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1] });
      });
    });
    await settle();
    expect(w.counts().rows.at(-1)).toBe("Move 6");
    expect(placementX(w.store, a.mesh)).toBe(60);
  });

  it("stops at the oldest step the engine still has", async () => {
    const undo = w.store.undo.bind(w.store);
    let left = 2;
    w.store.undo = () => {
      if (left-- > 0) {
        undo();
      }
    };
    await act(async () => row(0).click());
    await settle();
    expect(w.counts()).toMatchObject({ cursor: 3, undo: 3 });
  });
});
