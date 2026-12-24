// @vitest-environment jsdom
// The engine answers an undo a little later, and as late as it is busy, and a
// stroke goes on landing after its release. What the user asks for meanwhile
// waits its turn and starts from what was there by then: names, colours, locks,
// groups, moves, and their undo and redo. The History bar goes to the row
// clicked last, however fast the clicks come.
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Item } from "../../src/editor-core/document/editor-document";
import { useNamedGroups } from "../../src/features/collision/ux/use-named-groups";
import { PolylinePanel } from "../../src/features/polylines/ui/PolylinePanel";
import { makeCurve } from "../../src/features/polylines/ux/polyline";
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

describe("while an edit lands, whose turn comes first", () => {
  /** Asks for everything at once, before what is in hand has landed. */
  async function asked(...commands: (() => unknown)[]): Promise<readonly string[]> {
    let land!: () => void;
    void w.editor.edits.begin({ label: "Stroke" })?.commit(
      new Promise<void>((resolve) => {
        land = resolve;
      }),
    );
    for (const command of commands) {
      command();
    }
    expect(w.counts().rows).toEqual([]);
    land();
    await w.settle();
    return w.counts().rows;
  }

  it("two names: each is undone to the one before it", async () => {
    const rows = await asked(
      () => scene().rename.execute("B2", a.mesh),
      () => scene().rename.execute("C2", a.mesh),
    );
    expect(rows).toEqual(["Rename Mesh", "Rename Mesh"]);
    expect(item(a).name).toBe("C2");
    expect(await undoRedo(() => item(a).name)).toEqual(["C2", "B2", "C2"]);
  });

  it("two colours, and back to the first one", async () => {
    const start = item(a).color;
    const rows = await asked(
      () => scene().setColor.execute(0x111111, a.mesh),
      () => scene().setColor.execute(start, a.mesh),
    );
    expect(rows).toHaveLength(2);
    expect(await undoRedo(() => item(a).color)).toEqual([start, 0x111111, start]);
  });

  it("a lock clicked twice is one step; locked, then unlocked, is two", async () => {
    expect(
      await asked(
        () => scene().setLocked.execute(true, [a.mesh]),
        () => scene().setLocked.execute(true, [a.mesh]),
      ),
    ).toEqual(["Lock Mesh"]);
    w.editor.undo();
    await w.settle();
    expect(item(a).locked ?? false).toBe(false);
  });

  it("a lock taken back at once", async () => {
    const rows = await asked(
      () => scene().setLocked.execute(true, [a.mesh]),
      () => scene().setLocked.execute(false, [a.mesh]),
    );
    expect(rows).toEqual(["Lock Mesh", "Unlock Mesh"]);
    expect(await undoRedo(() => item(a).locked ?? false)).toEqual([false, true, false]);
  });

  it("two groups to compare, shown and named as when nothing waits", async () => {
    w.store.setDisplay(b.mesh, { visible: false });
    await asked(() => scene().createAnalyzeGroup.execute([a.mesh, b.mesh]));
    expect(groups()).toEqual([["A ↔ B", "A", "B"]]);
    expect(w.store.getSnapshot().meshes.get(b.mesh)?.desired.visible).toBe(true);
  });

  it("a copy is named as its mesh is by then, and a mesh locked by then stays", async () => {
    const rows = await asked(
      () => scene().rename.execute("A2", a.mesh),
      () => scene().duplicate.execute(a.mesh),
      () => scene().setLocked.execute(true, [b.mesh]),
      () => scene().remove.execute([b.mesh, c.mesh]),
      () => scene().remove.execute([b.mesh]),
    );
    expect(rows).toEqual(["Rename Mesh", "Duplicate Mesh", "Lock Mesh", "Remove 2 Meshes"]);
    expect(w.editor.document.getSnapshot().items.map((i) => i.name)).toEqual(["A2", "B", "D", "A2 copy"]);
  });

  it("the meshes of a group, one of which has gone by then", async () => {
    w.editor.document.createGroup("G", [a.mesh, b.mesh]);
    let remove = () => {};
    const Remove = () => {
      const { groups: of, removeGroupMeshes } = useNamedGroups();
      remove = () => removeGroupMeshes(of[0]);
      return null;
    };
    const panel = await mountPanel(w, <Remove />);
    await act(async () => {
      const rows = await asked(() => scene().remove.execute([a.mesh]), remove);
      expect(rows).toEqual(["Remove Mesh", "Remove Group Meshes"]);
    });
    expect(w.editor.document.getSnapshot().items.map((i) => i.name)).toEqual(["C", "D"]);
    await panel.close();
  });

  it("the polylines, as they are by then", async () => {
    const { document } = w.editor;
    const curve = makeCurve([0, 0, 0, 5, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0], true)!;
    const rim = () => ({ ...curve, id: document.newPolylineId(), name: "Rim", color: 0xffffff, visible: true });
    document.resetPolylines([rim()]);
    const panel = await mountPanel(w, <PolylinePanel />);
    const press = (name: string) => () => panel.button(`[data-polyline-action="${name}"]`)!.click();
    const points = () => document.getSnapshot().polylines.map((p) => [p.name, p.points.length / 3]);
    await act(async () => {
      expect(await asked(press("simplify"), press("offset"))).toEqual(["Edit Polylines", "Edit Polylines"]);
    });
    // The offset of the four corners, not of the five points there were at the click.
    expect(points()[0]).toEqual(["Rim", 4]);
    const offset = document.getSnapshot().polylines[1];
    w.editor.undo();
    await act(async () => w.settle());
    await panel.click('[data-polyline-action="offset"]');
    await act(async () => w.settle());
    expect(points()[1][1]).toBe(offset.points.length / 3);

    // What has gone by then is left alone, and not told of.
    act(() => document.resetPolylines([rim()]));
    w.store.clearHistory();
    await act(async () => {
      expect(await asked(press("remove"), press("resample"), press("tube"))).toEqual(["Edit Polylines"]);
    });
    expect(points()).toEqual([]);
    expect(panel.host.querySelector("[data-polyline-report]")?.textContent).toBe("Removed 1 polyline.");
    expect(w.editor.view.getSnapshot().toast).toBeNull();
    await panel.close();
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
