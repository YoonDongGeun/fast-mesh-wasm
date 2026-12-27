// The commands of the align tool without its panel: what each does to which mesh, by
// which settings, and what it finds. The engine is in a real Worker. The landmark
// pairs are in `pick-tools.test.ts`.
import type { Vec3 } from "fast-mesh-wasm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../../src/editor-core/document/types";
import { AlignTool } from "../../src/features/transform/tools/align-tool";
import { trianglesOf } from "../helpers/one-transaction";
import { allDone, createWorkerEditor, cube, type WorkerEditor } from "../helpers/worker-editor";

let w: WorkerEditor;
let tool: AlignTool;

beforeEach(async () => {
  w = await createWorkerEditor([AlignTool]);
  tool = w.editor.toolbox.get(AlignTool)!;
});

afterEach(() => {
  vi.restoreAllMocks();
  w.dispose();
});

const near = (v: readonly number[], digits = 3) => v.map((c) => expect.closeTo(c, digits));
const report = () => tool.getSnapshot().report;
const symmetry = () => w.editor.document.getSnapshot().symmetry;

/** About Z by `angle`. */
const turned = (angle: number): number[] => [
  ...[Math.cos(angle), -Math.sin(angle), 0],
  ...[Math.sin(angle), Math.cos(angle), 0],
  ...[0, 0, 1],
];

/** A closed wedge that is nowhere the same on both sides. */
function addWedge(name: string): Item {
  const corners = [
    [0, 0, 0], [3, 0, 0], [3, 2, 0], [0, 2, 0],
    [0, 0, 1], [3, 0, 1.8], [2.4, 2, 1.1], [0, 2, 1.4],
  ];
  return w.editor.document.addMesh(w.store, {
    name,
    positions: Float64Array.from(corners.flat()),
    indices: Uint32Array.from([
      0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4,
      1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7,
    ]),
    center: [1.5, 1, 0.9],
    radius: 2,
    volumeId: null,
    preset: null,
  });
}

/** Turns and moves a mesh, not undoable. */
async function putAt({ mesh }: Item, angle: number, translation: Vec3): Promise<void> {
  await w.editor.runner.run({ label: "Move" }, async () =>
    w.store.setPlacement(mesh, { rotation: turned(angle), translation }),
  );
  await w.settle();
  w.store.clearHistory();
  await w.settle();
}

describe("one mesh onto another", () => {
  let fixed: Item;
  let moving: Item;
  beforeEach(async () => {
    [fixed, moving] = [addWedge("Fixed"), addWedge("Moving")];
    w.editor.select(moving.mesh);
    await w.settle();
  });
  const placement = () => w.store.scene.placement(moving.mesh);

  it("ICP moves it there from nearby as one step, by the settings", async () => {
    await putAt(moving, 0.05, [0.05, -0.04, 0.03]);
    const register = vi.spyOn(w.scene.align!, "register");
    tool.set({ maxIterations: 80, overlap: 0.9 });
    const done = await tool.commands.icp.execute();
    await w.settle();
    expect(register).toHaveBeenLastCalledWith(moving.mesh, fixed.mesh, { maxIterations: 80, overlap: 0.9, apply: false });
    expect(w.counts()).toEqual(allDone("ICP Align"));
    expect(w.editor.view.getSnapshot().historyStack.steps[0].detail).toBe("Moving");
    expect(tool.getSnapshot().icp).toBe(done);
    expect(done!.rmse).toBeLessThan(0.05);
    // What it found is there to see: there is no more to say.
    expect(report()).toBeNull();

    tool.set({ maxDistance: 5 });
    await tool.commands.icp.execute();
    expect(register).toHaveBeenLastCalledWith(moving.mesh, fixed.mesh, expect.objectContaining({ maxDistance: 5 }));
  });

  it("coarse + ICP brings it from anywhere, and says how each stage went", async () => {
    await putAt(moving, Math.PI / 2, [12, -7, 4]);
    await tool.commands.coarseIcp.execute();
    await w.settle();
    expect(w.counts()).toEqual(allDone("Coarse + ICP Align"));
    expect(placement().translation).toEqual(near([0, 0, 0], 2));
    const { multistage } = tool.getSnapshot();
    expect(multistage!.stages.map((s) => s.label)).toEqual(["Coarse (oriented bounding box)", "ICP"]);
    expect(multistage!.warning).toBeNull();

    // Only the last of them is there to see: it moved the mesh from where the other left it.
    await tool.commands.icp.execute();
    await w.settle();
    expect(tool.getSnapshot()).toMatchObject({ multistage: null, icp: { applied: true } });
    w.editor.undo();
    w.editor.undo();
    await w.settle();
    expect(placement().translation).toEqual([12, -7, 4]);
  });

  it("is about the two meshes that were chosen, whichever is selected", async () => {
    w.editor.document.setAlignPair({ moving: fixed.mesh });
    const register = vi.spyOn(w.scene.align!, "register");
    await tool.commands.icp.execute();
    expect(register).toHaveBeenLastCalledWith(fixed.mesh, moving.mesh, expect.anything());
  });

  it("needs two meshes, and the one that moves not to be locked", async () => {
    const both = [tool.commands.icp, tool.commands.coarseIcp];
    const can = () => both.map((command) => command.canExecute());
    w.editor.document.setMeshLocked(fixed.mesh, true);
    expect(can()).toEqual([true, true]);
    w.editor.document.setMeshLocked(moving.mesh, true);
    expect(can()).toEqual([false, false]);
    w.editor.document.setMeshLocked(moving.mesh, false);
    w.editor.document.removeMesh(w.store, fixed);
    expect(can()).toEqual([false, false]);
    expect(await tool.commands.icp.execute()).toBeUndefined();
  });

  it("says why it failed, and leaves the mesh where it was", async () => {
    await putAt(moving, 0.05, [0.05, -0.04, 0.03]);
    await tool.commands.icp.execute();
    await w.settle();
    const before = placement();
    vi.spyOn(w.scene.align!, "registerMultistage").mockRejectedValueOnce(new Error("no room"));
    expect(await tool.commands.coarseIcp.execute()).toBeUndefined();
    await w.settle();
    expect(report()).toEqual({ label: "Coarse + ICP Align", text: "no room", error: true, mesh: moving.mesh });
    expect(tool.getSnapshot()).toMatchObject({ icp: null, multistage: null });
    expect(placement()).toEqual(before);
    expect(w.counts()).toEqual(allDone("ICP Align"));
  });

  it("keeps its settings when it is left, and not what it found", async () => {
    w.editor.openTool("align");
    tool.set({ overlap: 0.7 });
    await tool.commands.icp.execute();
    await w.settle();
    w.editor.closeTool();
    w.editor.openTool("align");
    expect(tool.getSnapshot()).toMatchObject({ overlap: 0.7, icp: null, multistage: null, report: null });
  });
});

describe("the symmetry plane", () => {
  let box: Item;
  beforeEach(async () => {
    const { positions, indices } = cube(1);
    box = w.editor.document.addMesh(w.store, {
      name: "Box",
      positions: positions.map((c, k) => c * [2, 1, 0.5][k % 3]),
      indices,
      center: [0, 0, 0],
      radius: 2.5,
      volumeId: null,
      preset: null,
    });
    await w.settle();
  });

  it("is found also on a locked mesh, in the mesh's own coordinates, and is nothing to undo", async () => {
    await putAt(box, Math.PI / 4, [5, -3, 2]);
    w.editor.document.setMeshLocked(box.mesh, true);
    const { detectSymmetry } = tool.commands;
    expect(detectSymmetry.canExecute()).toBe(true);
    await detectSymmetry.execute();
    await w.settle();
    const plane = symmetry()!;
    expect(plane.mesh).toBe(box.mesh);
    expect(plane.score).toBeGreaterThan(0.99);
    // One of the three planes through its middle.
    expect(Math.max(...plane.normal.map(Math.abs))).toBeCloseTo(1, 4);
    expect(plane.point.reduce((sum, c, k) => sum + c * plane.normal[k], 0)).toBeCloseTo(0, 4);
    expect(w.counts()).toEqual(allDone());
    expect(report()).toBeNull();
  });

  it("is that of the mesh picked for it, else of the selected one, else of the first", async () => {
    const second = w.addCube("Second", 1, [5, 0, 0]);
    await w.settle();
    const found = async () => {
      await tool.commands.detectSymmetry.execute();
      return symmetry()?.mesh;
    };
    expect(await found()).toBe(box.mesh);
    w.editor.select(second.mesh);
    expect(await found()).toBe(second.mesh);
    tool.set({ symmetryMesh: box.mesh });
    expect(await found()).toBe(box.mesh);
    expect(tool.symmetryItem?.name).toBe("Box");
    w.editor.document.removeMesh(w.store, box);
    expect(tool.getSnapshot().symmetryMesh).toBeNull();
    expect(tool.symmetryItem?.name).toBe("Second");
  });

  it("is not that of a mesh that went away meanwhile", async () => {
    const asked = tool.commands.detectSymmetry.execute();
    const transaction = w.editor.transactions.begin({ label: "Remove Mesh", changes: [box.mesh] })!;
    w.editor.document.removeMesh(w.store, box);
    void transaction.commit();
    await asked;
    await w.settle();
    expect(symmetry()).toBeNull();
  });

  it("mirrors its mesh, whichever is selected, as one step", async () => {
    const { mirror } = tool.commands;
    const other = w.addCube("Other", 1, [9, 0, 0]);
    await w.settle();
    expect(mirror.canExecute()).toBe(false);
    w.editor.document.setSymmetry({ mesh: box.mesh, point: [2, 0, 0], normal: [1, 0, 0], errorRms: 0, score: 1 });
    w.editor.select(other.mesh);
    const before = trianglesOf(w, box.mesh);
    await mirror.execute();
    await w.settle();
    expect(w.counts()).toEqual(allDone("Mirror Across Symmetry"));
    const xs = trianglesOf(w, box.mesh).flatMap((t) => t.split(" ").map((corner) => Number(corner.split(",")[0])));
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([2, 6]);
    expect(report()).toEqual({
      label: "Mirror Across Symmetry",
      text: "Box is its mirror image now",
      error: false,
      mesh: box.mesh,
    });
    w.editor.undo();
    await w.settle();
    expect(trianglesOf(w, box.mesh)).toEqual(before);

    w.editor.document.setMeshLocked(box.mesh, true);
    expect(mirror.canExecute()).toBe(false);
  });

  it("leaves a mesh without a surface as it is", async () => {
    const empty = w.editor.document.addMesh(w.store, {
      name: "Empty",
      positions: new Float64Array(0),
      indices: new Uint32Array(0),
      center: [0, 0, 0],
      radius: 0,
      volumeId: null,
      preset: null,
    });
    await w.settle();
    w.editor.document.setSymmetry({ mesh: empty.mesh, point: [0, 0, 0], normal: [1, 0, 0], errorRms: 0, score: 1 });
    await tool.commands.mirror.execute();
    await w.settle();
    expect(w.counts()).toEqual(allDone());
    expect(report()).toBeNull();
  });

  it("is hidden with what was said of it", async () => {
    await tool.commands.detectSymmetry.execute();
    await tool.commands.mirror.execute();
    expect(report()).not.toBeNull();
    tool.hideSymmetry();
    expect(symmetry()).toBeNull();
    expect(report()).toBeNull();
  });
});
