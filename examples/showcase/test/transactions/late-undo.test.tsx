// @vitest-environment jsdom
// The engine answers an undo a little later, and as late as it is busy, and a
// stroke goes on landing after its release. What the user asks for meanwhile
// waits its turn and starts from what was there by then: names, colours, locks,
// groups, moves, and their undo and redo. The History bar goes to the row
// clicked last, however fast the clicks come.
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../../src/editor-core/document/editor-document";
import { ExtrudeTool } from "../../src/features/mesh-edit/tools/extrude-tool";
import { RemeshTool } from "../../src/features/mesh-edit/tools/remesh-tool";
import { SimplifyTool } from "../../src/features/mesh-edit/tools/simplify-tool";
import { ModelingPanel } from "../../src/features/mesh-edit/ui/ModelingPanel";
import { defaultTargetEdge, edgeStats } from "../../src/features/mesh-edit/ux/isotropic-remesh";
import { RepairTool } from "../../src/features/mesh-repair/tools/repair-tool";
import { PolylinePanel } from "../../src/features/polylines/ui/PolylinePanel";
import { makeCurve } from "../../src/features/polylines/ux/polyline";
import { HistoryBar } from "../../src/shell/ui/HistoryBar";
import { mountPanel, type Panel, trianglesOf } from "../helpers/one-transaction";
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
const commands = () => w.editor.commands;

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
      () => commands().rename.execute("second", a.mesh),
      () => commands().rename.execute("third", a.mesh),
    );
    expect(await undoRedo(() => item(a).name)).toEqual(["third", "A", "third"]);
  });

  it("a colour, and the shading", async () => {
    const start = item(a).color;
    await undoneThen(
      () => commands().setColor.execute(0x111111, a.mesh),
      () => commands().setColor.execute(0x222222, a.mesh),
    );
    expect(await undoRedo(() => item(a).color)).toEqual([0x222222, start, 0x222222]);
    w.editor.undo();
    await w.settle();
    await undoneThen(
      () => commands().setShadingOverride.execute("flat", a.mesh),
      () => commands().setShadingOverride.execute("matcap", a.mesh),
    );
    expect(await undoRedo(() => item(a).shadingOverride)).toEqual(["matcap", null, "matcap"]);
  });

  it("the locks of meshes, one of them locked by what was undone", async () => {
    await undoneThen(
      () => commands().setLocked.execute(true, [a.mesh]),
      () => commands().setLocked.execute(true, [a.mesh, b.mesh]),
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
      () => commands().createGroup.execute("G1", [a.mesh, b.mesh]),
      () => commands().createGroup.execute("G2", [c.mesh]),
    );
    expect(await undoRedo(groups)).toEqual([[["G2", "C"]], [], [["G2", "C"]]]);
  });

  it("the meshes of a group", async () => {
    w.editor.document.createGroup("G", [a.mesh, b.mesh]);
    const { id } = w.editor.document.getSnapshot().meshGroups[0];
    await undoneThen(
      () => commands().addToGroup.execute(id, [c.mesh]),
      () => commands().addToGroup.execute(id, [d.mesh]),
    );
    expect(await undoRedo(groups)).toEqual([[["G", "A", "B", "D"]], [["G", "A", "B"]], [["G", "A", "B", "D"]]]);
  });

  it("a group renamed, then dissolved", async () => {
    w.editor.document.createGroup("G", [a.mesh]);
    const { id } = w.editor.document.getSnapshot().meshGroups[0];
    await undoneThen(
      () => commands().renameGroup.execute(id, "H"),
      () => commands().removeGroup.execute(id),
    );
    expect(await undoRedo(groups)).toEqual([[], [["G", "A"]], []]);
  });
});

describe("a tool right after an undo works on the triangles there are by then", () => {
  let simplify: SimplifyTool;
  let extrude: ExtrudeTool;
  beforeEach(() => {
    w.store.select(a.mesh);
    [simplify, extrude] = [w.editor.toolbox.get(SimplifyTool)!, w.editor.toolbox.get(ExtrudeTool)!];
  });
  const live = () => trianglesOf(w, a.mesh).length;

  const subdivide = (levels: number) => {
    simplify.set({ levels });
    return simplify.commands.subdivide.execute();
  };
  const leave = (percent: number) => {
    simplify.set({ percent });
    return simplify.commands.simplify.execute();
  };

  /** The mesh as `first` leaves it, on its way back: what is asked for now waits for the undo. */
  async function takenBack(first: () => Promise<unknown>): Promise<void> {
    await first();
    await w.settle();
    w.editor.undo();
    expect(w.store.stepPending).toBe(true);
  }

  /** Takes faces out of the mesh, and leaves the selection alone. */
  const remove = (faces: number[]) =>
    w.editor.runner.run({ label: "Remove" }, async () => {
      await w.scene.repair.deleteSelectedFaces(a.mesh, Uint32Array.from(faces));
    });

  it("a share of them", async () => {
    await subdivide(2);
    await w.settle();
    w.store.clearHistory();
    expect(live()).toBe(192);
    await takenBack(() => leave(25));
    await leave(50);
    await w.settle();
    expect(live()).toBe(96);
    expect(w.counts()).toMatchObject({ undo: 1, redo: 0, cursor: 1 });
  });

  it("their mean edge", async () => {
    const views = w.scene.views(a.mesh);
    const edge = defaultTargetEdge(edgeStats(views.positions(), views.indices()).meanEdge);
    await takenBack(() => subdivide(2));
    const repair = vi.spyOn(w.store, "repair");
    await w.editor.toolbox.get(RemeshTool)!.commands.remesh.execute();
    expect(repair).toHaveBeenCalledWith(a.mesh, expect.objectContaining({ op: "remeshSurface", targetEdgeLength: edge }));
  });

  it("the selected faces: all that are back", async () => {
    w.editor.document.setSelectedFaces(a.id, Uint32Array.from([0, 1]));
    await takenBack(() => remove([0]));
    await extrude.commands.faces.execute();
    await w.settle();
    // Both halves of a side of the cube, with walls along its four edges.
    expect(live()).toBe(12 + 8);
  });

  it("the selected faces, if they are still there", async () => {
    await takenBack(() => subdivide(1));
    w.editor.document.setSelectedFaces(a.id, Uint32Array.from([40, 41]));
    await extrude.commands.faces.execute();
    await w.settle();
    expect(extrude.getSnapshot().report?.text).toBe("The selected faces are no longer there.");
    expect(live()).toBe(12);
    expect(w.counts().undo).toBe(0);
  });

  it.each([
    ["denoise", "Denoise"],
    ["delaunayFlips", "Delaunay flips"],
  ] as const)("the selected faces to clean up: %s", async (command, label) => {
    const tool = w.editor.toolbox.get(RepairTool)!;
    const run = () => tool.commands[command].execute();
    w.store.select(a.mesh);
    tool.set({ selectedOnly: true });
    const engine = vi.spyOn(w.scene, command);
    w.editor.document.setSelectedFaces(a.id, Uint32Array.from([0, 1]));
    await takenBack(() => remove([0]));
    await run();
    expect(Array.from(engine.mock.calls[0][1]?.region ?? [])).toEqual([0, 1]);
    await w.settle();

    await takenBack(() => subdivide(1));
    w.editor.document.setSelectedFaces(a.id, Uint32Array.from([40, 41]));
    await run();
    expect(engine).toHaveBeenCalledOnce();
    expect(tool.getSnapshot().report).toMatchObject({ label, text: "The selected faces are no longer there.", error: true });
  });

  it("the size of the mesh, for a lattice", async () => {
    const fill = vi.spyOn(w.scene, "latticeFill").mockRejectedValue(new Error("enough"));
    const panel = await mountPanel(w, <ModelingPanel tool="lattice" />);
    const press = () => panel.button("[data-lattice-run]")!.click();
    const threeTimesAsBig = () =>
      w.editor.runner.run({ label: "Scale" }, async () => {
        w.store.setPlacement(a.mesh, { ...w.scene.placement(a.mesh), scale: [3, 3, 3] });
      });
    await act(async () => {
      press();
      await w.settle();
      await takenBack(threeTimesAsBig);
      press();
      await w.settle();
    });
    expect(fill).toHaveBeenCalledTimes(2);
    expect(fill.mock.calls[1]).toEqual(fill.mock.calls[0]);
    await panel.close();
  });
});

describe("while a transaction lands, whose turn comes first", () => {
  /** Asks for everything at once, before what is in hand has landed. */
  async function asked(...commands: (() => unknown)[]): Promise<readonly string[]> {
    let land!: () => void;
    void w.editor.transactions.begin({ label: "Stroke" })?.commit(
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
      () => commands().rename.execute("B2", a.mesh),
      () => commands().rename.execute("C2", a.mesh),
    );
    expect(rows).toEqual(["Rename Mesh", "Rename Mesh"]);
    expect(item(a).name).toBe("C2");
    expect(await undoRedo(() => item(a).name)).toEqual(["C2", "B2", "C2"]);
  });

  it("two colours, and back to the first one", async () => {
    const start = item(a).color;
    const rows = await asked(
      () => commands().setColor.execute(0x111111, a.mesh),
      () => commands().setColor.execute(start, a.mesh),
    );
    expect(rows).toHaveLength(2);
    expect(await undoRedo(() => item(a).color)).toEqual([start, 0x111111, start]);
  });

  it("a lock clicked twice is one step; locked, then unlocked, is two", async () => {
    expect(
      await asked(
        () => commands().setLocked.execute(true, [a.mesh]),
        () => commands().setLocked.execute(true, [a.mesh]),
      ),
    ).toEqual(["Lock Mesh"]);
    w.editor.undo();
    await w.settle();
    expect(item(a).locked ?? false).toBe(false);
  });

  it("a lock taken back at once", async () => {
    const rows = await asked(
      () => commands().setLocked.execute(true, [a.mesh]),
      () => commands().setLocked.execute(false, [a.mesh]),
    );
    expect(rows).toEqual(["Lock Mesh", "Unlock Mesh"]);
    expect(await undoRedo(() => item(a).locked ?? false)).toEqual([false, true, false]);
  });

  it("two groups to compare, shown and named as when nothing waits", async () => {
    w.store.setDisplay(b.mesh, { visible: false });
    await asked(() => commands().createAnalyzeGroup.execute([a.mesh, b.mesh]));
    expect(groups()).toEqual([["A ↔ B", "A", "B"]]);
    expect(w.store.getSnapshot().meshes.get(b.mesh)?.desired.visible).toBe(true);
  });

  it("a copy is named as its mesh is by then, and a mesh locked by then stays with what goes along", async () => {
    const rows = await asked(
      () => commands().rename.execute("A2", a.mesh),
      () => commands().duplicate.execute(a.mesh),
      () => commands().setLocked.execute(true, [b.mesh]),
      () => commands().remove.execute([b.mesh, c.mesh]),
      () => commands().remove.execute([b.mesh]),
    );
    expect(rows).toEqual(["Rename Mesh", "Duplicate Mesh", "Lock Mesh"]);
    expect(w.editor.document.getSnapshot().items.map((i) => i.name)).toEqual(["A2", "B", "C", "D", "A2 copy"]);
  });

  it("the polylines, as they are by then", async () => {
    const { document } = w.editor;
    const curve = makeCurve([0, 0, 0, 5, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0], true)!;
    const rim = () => ({ ...curve, id: document.newPolylineId(), name: "Rim", color: 0xffffff, visible: true });
    document.resetPolylines([rim()]);
    const panel = await mountPanel(w, <PolylinePanel />);
    const press = (name: string) => () => panel.button(`[data-polyline-action="${name}"]`)!.click();
    const reports = () => [...panel.host.querySelectorAll("[data-tool-report]")].map((line) => line.textContent);
    await panel.click('[data-polyline-action="simplify"]');
    await act(async () => w.settle());
    expect(reports()).toEqual(["Simplify Polylines: 5 points → 4"]);
    await act(async () => {
      w.editor.undo();
      expect(w.store.stepPending).toBe(true);
      press("resample")();
      await w.settle();
    });
    // Of the five points that are back, not of the four corners there were at the click.
    expect(reports()).toEqual([expect.stringMatching(/^Resample Polylines: 5 points → /)]);

    // What has gone by then is left alone, and not told of.
    act(() => document.resetPolylines([rim()]));
    w.store.clearHistory();
    await act(async () => {
      expect(await asked(press("remove"), press("resample"))).toEqual(["Remove Polylines"]);
    });
    expect(document.getSnapshot().polylines).toEqual([]);
    expect(reports()).toEqual([]);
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
    commands().renameGroup.execute(id, "H");
    commands().addToGroup.execute(id, [c.mesh]);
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
