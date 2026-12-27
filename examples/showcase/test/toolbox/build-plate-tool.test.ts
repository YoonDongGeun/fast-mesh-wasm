// What the build plate tool does without its panel: it packs meshes on the
// plate, says which it left and why, and makes copies of the selected one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../../src/editor-core/document/types";
import { readPlacedMesh } from "../../src/engine/ops/placement-ops";
import { BuildPlateTool } from "../../src/features/build-plate/tools/build-plate-tool";
import { worldBounds } from "../../src/features/transform/ux/placement-math";
import { allDone, createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

let w: WorkerEditor;
let tool: BuildPlateTool;
let a: Item;
let b: Item;
let c: Item;

beforeEach(async () => {
  w = await createWorkerEditor([BuildPlateTool]);
  tool = w.editor.toolbox.get(BuildPlateTool)!;
  [a, b, c] = ["A", "B", "C"].map((name, k) => w.addCube(name, 1, [4 * k, 0, 7]));
  await w.settle();
});

afterEach(() => {
  vi.restoreAllMocks();
  w.dispose();
});

const select = (...items: readonly Item[]) => {
  w.store.select(items[0]?.mesh ?? null);
  w.editor.document.setMulti(items.map((item) => item.mesh));
};
/** Where the mesh begins in the world, along each axis. */
const lowest = (item: Item) => worldBounds(readPlacedMesh(w.scene, item.mesh))!.min;
const arrange = () => tool.commands.arrange;
const clone = () => tool.commands.clone;
const names = (items: readonly Item[]) => items.map((item) => item.name);
const report = () => tool.getSnapshot().report;

describe("Arrange", () => {
  it("takes the selected meshes, or all that show", () => {
    expect(names(tool.targets("selected"))).toEqual([]);
    expect(arrange().canExecute()).toBe(false);
    select(c, a);
    expect(names(tool.targets("selected"))).toEqual(["A", "C"]);
    expect(arrange().canExecute()).toBe(true);
    select();
    tool.setScope("all");
    w.store.setDisplay(b.mesh, { visible: false });
    expect(names(tool.targets("all"))).toEqual(["A", "C"]);
    expect(arrange().canExecute()).toBe(true);
  });

  it("rests them on the plate, which it shows, and says which it left and why", async () => {
    w.editor.document.setMeshLocked(b.mesh, true);
    tool.setScope("all");
    await arrange().execute();
    await w.settle();
    expect([a, b, c].map((item) => lowest(item)[2])).toEqual([0, 6, 0]);
    expect(w.editor.view.getSnapshot().buildPlate.visible).toBe(true);
    expect(report()).toMatchObject({ label: "Arrange on Plate", text: "Arranged 2 of 3 meshes", error: false, mesh: null });
    expect(tool.getSnapshot().left).toEqual(["Locked: B"]);
    expect(w.counts()).toEqual(allDone("Arrange on Plate"));
  });

  it("needs a plate with a size", () => {
    select(a);
    w.editor.view.setBuildPlate({ depth: 0 });
    expect(arrange().canExecute()).toBe(false);
  });

  it("no longer says what it left once it is asked again, also when that fails", async () => {
    w.editor.document.setMeshLocked(b.mesh, true);
    select(a, b);
    await arrange().execute();
    await w.settle();
    expect(tool.getSnapshot().left).toHaveLength(1);
    vi.spyOn(w.store, "setPlacement").mockImplementation(() => {
      throw new Error("no room");
    });
    select(c);
    await arrange().execute();
    await w.settle();
    expect(report()).toMatchObject({ text: "no room", error: true });
    expect(tool.getSnapshot().left).toEqual([]);
    expect(lowest(c)[2]).toBe(6);
  });
});

describe("Clone Mesh", () => {
  it("makes copies of the selected mesh, also of a locked one, and selects them with it", async () => {
    expect(clone().canExecute()).toBe(false);
    select(b);
    w.editor.document.setMeshLocked(b.mesh, true);
    tool.setLayout({ pattern: "linear", axis: "+y", copies: 2, spacing: 1 });
    const copies = await clone().execute();
    await w.settle();
    expect(names(copies!)).toEqual(["B copy", "B copy 2"]);
    // Each is a mesh's width and the spacing farther.
    expect(copies!.map((item) => lowest(item)[1])).toEqual([-1 + 3, -1 + 6]);
    expect(w.editor.document.getSnapshot().multi).toEqual([b, ...copies!].map((item) => item.mesh));
    expect(report()).toMatchObject({ label: "Clone Mesh", text: "Added 2 copies of B, selected with it", mesh: b.mesh });
    expect(w.counts()).toEqual(allDone("Clone Mesh"));
  });

  it("cannot make no copies, or a part of one", () => {
    select(a);
    for (const [copies, can] of [[1, true], [0, false], [2.5, false], [1000, true], [1001, false]] as const) {
      tool.setLayout({ copies });
      expect(clone().canExecute(), `${copies}`).toBe(can);
    }
  });
});
