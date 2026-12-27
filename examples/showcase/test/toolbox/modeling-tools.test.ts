// The tools that reshape a mesh by numbers, or make a new one of several,
// without a page: what each works on, what its settings ask the engine for, what
// it says of it, and what is left when a mesh goes. The engine is in a real Worker.
import type { MeshHandle } from "fast-mesh-wasm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../../src/editor-core/document/types";
import type { EditorToolClass } from "../../src/editor-core/editor-tool";
import { trianglesOf } from "../../src/engine/ops/live-triangles";
import { BatchBooleanTool } from "../../src/features/mesh-edit/tools/batch-boolean-tool";
import { BooleanTool, pickOtherMesh } from "../../src/features/mesh-edit/tools/boolean-tool";
import { ConvexHullTool } from "../../src/features/mesh-edit/tools/convex-hull-tool";
import { ExtrudeTool } from "../../src/features/mesh-edit/tools/extrude-tool";
import { HollowTool } from "../../src/features/mesh-edit/tools/hollow-tool";
import { LatticeTool } from "../../src/features/mesh-edit/tools/lattice-tool";
import { isVoxelOffset, offsetBlocked, OffsetTool } from "../../src/features/mesh-edit/tools/offset-tool";
import { RemeshTool } from "../../src/features/mesh-edit/tools/remesh-tool";
import { simplifyTarget, SimplifyTool } from "../../src/features/mesh-edit/tools/simplify-tool";
import { allDone, createWorkerEditor, cube, type WorkerEditor } from "../helpers/worker-editor";

let w: WorkerEditor;

beforeEach(async () => {
  w = await createWorkerEditor();
});

afterEach(() => {
  vi.restoreAllMocks();
  w.dispose();
});

const names = () => w.editor.document.getSnapshot().items.map((i) => i.name);
const triangles = (item: Item) => trianglesOf(w.scene, item.mesh);
const lock = (item: Item, locked = true) => w.editor.document.setMeshLocked(item.mesh, locked);
const toolOf = <T extends InstanceType<EditorToolClass>>(type: new (...args: never[]) => T): T =>
  w.editor.toolbox.get(type)!;
/** Shift-clicks these meshes, one after the other. */
const pickAll = (...items: Item[]) => items.forEach((item, k) => w.editor.select(item.mesh, k > 0));

const undo = async () => {
  w.editor.undo();
  await w.settle();
};

/** Takes all its triangles; the mesh stays. */
const empty = async (item: Item) => {
  const all = Uint32Array.from({ length: triangles(item) }, (_, t) => t);
  await w.editor.runner.run({ label: "Empty it", changes: [item.mesh] }, async () => {
    await w.store.edit(item.mesh, [{ op: "removeTriangles", triangles: all }]);
  });
  await w.settle();
  expect(triangles(item)).toBe(0);
};

describe("Boolean", () => {
  let tool: BooleanTool;
  let a: Item;
  let b: Item;
  beforeEach(async () => {
    tool = toolOf(BooleanTool);
    [a, b] = [w.addCube("A", 2), w.addCube("B", 1, [2, 0.5, 0.5])];
    await w.settle();
  });

  it("is of the selected mesh and the first other one, unless they are picked", () => {
    const c = w.addCube("C");
    expect([tool.target, tool.source]).toEqual([a, b]);
    w.editor.select(b.mesh);
    expect([tool.target, tool.source]).toEqual([b, a]);
    tool.set({ target: a.mesh, source: c.mesh });
    expect([tool.target, tool.source]).toEqual([a, c]);
    // B cannot be A as well.
    tool.set({ target: c.mesh });
    expect([tool.target, tool.source]).toEqual([c, a]);
  });

  it("lets go of a pick whose mesh is removed", () => {
    tool.set({ target: b.mesh, source: a.mesh });
    w.editor.commands.remove.execute([b.mesh]);
    expect(tool.getSnapshot()).toMatchObject({ target: null, source: a.mesh });
    expect(tool.target).toBe(a);
    // With itself there is nothing to do.
    expect(tool.source).toBe(a);
    expect(tool.commands.combine.canExecute()).toBe(false);
  });

  it("adds the result as a mesh of its own, or gives it to A and removes B", async () => {
    const made = await tool.commands.combine.execute();
    await w.settle();
    expect(names()).toHaveLength(3);
    expect(tool.getSnapshot().report).toEqual({
      label: "Boolean",
      text: `${made!.name}: ${made!.triangles.toLocaleString()} triangles`,
      error: false,
      mesh: null,
    });
    expect(w.counts()).toEqual(allDone("Boolean"));
    expect(w.editor.view.getSnapshot().historyStack.steps[0].detail).toBe("A union B");
    await undo();
    expect(names()).toEqual(["A", "B"]);

    tool.set({ op: "subtract", keepOriginals: false });
    await tool.commands.combine.execute();
    await w.settle();
    expect(names()).toEqual(["A"]);
    expect(triangles(a)).toBeGreaterThan(12);
  });

  it("is held by a lock on either of them only when they are not kept", () => {
    const { combine } = tool.commands;
    for (const item of [a, b]) {
      lock(item);
      expect(combine.canExecute()).toBe(true);
      tool.set({ keepOriginals: false });
      expect(combine.canExecute()).toBe(false);
      tool.set({ keepOriginals: true });
      lock(item, false);
    }
  });

  it("picks another mesh than the first, if there is one", () => {
    const items = [a, b, w.addCube("C")];
    expect(pickOtherMesh(items, a, null)).toBe(b);
    expect(pickOtherMesh(items, a, items[2].mesh)).toBe(items[2]);
    expect(pickOtherMesh(items, b, b.mesh)).toBe(a);
    expect(pickOtherMesh(items, a, { __mesh: 99 } as unknown as MeshHandle)).toBe(b);
    expect(pickOtherMesh([a], a, null)).toBe(a);
    expect(pickOtherMesh([], null, null)).toBeNull();
  });
});

describe("Multi-mesh boolean", () => {
  let tool: BatchBooleanTool;
  let all: Item[];
  beforeEach(async () => {
    tool = toolOf(BatchBooleanTool);
    all = [w.addCube("A", 2), w.addCube("B", 1, [2, 0.3, 0.2]), w.addCube("C", 1, [-2, -0.3, 0.1])];
    await w.settle();
  });

  it("takes the meshes that were shift-clicked, from two on", async () => {
    const [a, b, c] = all;
    const { combine } = tool.commands;
    w.editor.select(b.mesh);
    expect(tool.inputs).toEqual([b]);
    expect(combine.canExecute()).toBe(false);
    pickAll(b, a, c);
    expect(tool.inputs).toEqual([b, a, c]);
    await combine.execute();
    await w.settle();
    expect(names()).toEqual(["A", "B", "C", "B union +2"]);
    expect(tool.getSnapshot().report).toMatchObject({
      label: "Multi-mesh boolean",
      text: expect.stringContaining("inputs kept"),
      error: false,
      mesh: null,
    });
    expect(w.editor.view.getSnapshot().historyStack.steps[0].detail).toBe("3 meshes");
  });

  it("gives the result to the first and removes the others when they are not kept, unless one is locked", async () => {
    const { combine } = tool.commands;
    pickAll(...all);
    lock(all[2]);
    expect(combine.canExecute()).toBe(true);
    tool.set({ keepInputs: false, op: "subtract" });
    expect(combine.canExecute()).toBe(false);
    lock(all[2], false);
    await combine.execute();
    await w.settle();
    expect(names()).toEqual(["A"]);
    await undo();
    expect(names()).toEqual(["A", "B", "C"]);
  });

  it("says so when nothing is left, and leaves everything as it was", async () => {
    const far = w.addCube("Far", 1, [50, 0, 0]);
    pickAll(all[0], far);
    tool.set({ op: "intersect", keepInputs: false });
    expect(await tool.commands.combine.execute()).toBeUndefined();
    await w.settle();
    expect(tool.getSnapshot().report?.error).toBe(true);
    expect(names()).toEqual(["A", "B", "C", "Far"]);
    expect(w.counts()).toEqual(allDone());
  });
});

describe("Offset and Shell", () => {
  let tool: OffsetTool;
  let box: Item;
  beforeEach(async () => {
    tool = toolOf(OffsetTool);
    box = w.addCube("Box", 5);
    await w.settle();
  });
  const top = () => Math.max(...w.scene.views(box.mesh).positions());

  it("moves the surface by the distance, and says how far", async () => {
    tool.set({ distance: 0.5, algorithm: "normal" });
    await tool.commands.offset.execute();
    await w.settle();
    expect(top()).toBeGreaterThan(5);
    expect(tool.getSnapshot().report).toMatchObject({
      label: "Offset",
      text: expect.stringMatching(/^Offset: moved 8 vertices/),
      error: false,
      mesh: box.mesh,
    });
    expect(w.counts()).toEqual(allDone("Offset"));
    await undo();
    expect(top()).toBe(5);
  });

  it("asks for the voxel size that was typed, or for none", async () => {
    const repair = vi.spyOn(w.store, "repair").mockRejectedValue(new Error("no room"));
    tool.set({ algorithm: "fhEdt", distance: 1.25, voxelSize: "0.4" });
    await tool.commands.offset.execute();
    expect(repair).toHaveBeenLastCalledWith(box.mesh, {
      op: "offset",
      distance: 1.25,
      algorithm: "fhEdt",
      voxelSize: 0.4,
    });
    tool.set({ voxelSize: "" });
    await tool.commands.offset.execute();
    expect(repair).toHaveBeenLastCalledWith(box.mesh, { op: "offset", distance: 1.25, algorithm: "fhEdt" });
    expect(tool.getSnapshot().report).toEqual({ label: "Offset", text: "no room", error: true, mesh: box.mesh });
    expect(w.counts()).toEqual(allDone());
  });

  it("cannot go by no distance, except by voxels, nor by a voxel size that is none", () => {
    expect((["auto", "normal", "bvhSdf", "fhEdt"] as const).map(isVoxelOffset)).toEqual([false, false, true, true]);
    const by = { algorithm: "auto", distance: 0, voxelSize: "" } as const;
    expect(offsetBlocked(by)).toBe(true);
    expect(offsetBlocked({ ...by, distance: 0.5 })).toBe(false);
    // The normal offset has no voxels.
    expect(offsetBlocked({ ...by, distance: 0.5, voxelSize: "0" })).toBe(false);
    expect(offsetBlocked({ ...by, algorithm: "bvhSdf" })).toBe(false);
    expect(offsetBlocked({ ...by, algorithm: "fhEdt", voxelSize: "0.4" })).toBe(false);
    expect(offsetBlocked({ ...by, algorithm: "fhEdt", voxelSize: "0" })).toBe(true);
    expect(offsetBlocked({ ...by, algorithm: "bvhSdf", voxelSize: "x" })).toBe(true);

    tool.set({ distance: 0 });
    expect(tool.commands.offset.canExecute()).toBe(false);
    expect(tool.commands.shell.canExecute()).toBe(true);
    tool.set({ wall: 0 });
    expect(tool.commands.shell.canExecute()).toBe(false);
  });

  it("gives the mesh a wall", async () => {
    tool.set({ wall: 0.5 });
    await tool.commands.shell.execute();
    await w.settle();
    expect(triangles(box)).toBe(24);
    expect(tool.getSnapshot().report?.text).toMatch(/^Shell: added/);
    expect(w.counts()).toEqual(allDone("Shell"));
  });
});

describe("Simplify and Subdivide", () => {
  let tool: SimplifyTool;
  let box: Item;
  beforeEach(async () => {
    tool = toolOf(SimplifyTool);
    box = w.addCube("Box", 5);
    await w.settle();
  });

  it("makes four triangles of each, as often as it is told", async () => {
    tool.set({ levels: 2 });
    await tool.commands.subdivide.execute();
    await w.settle();
    expect(triangles(box)).toBe(12 * 16);
    expect(tool.getSnapshot().report?.label).toBe("Subdivide");
  });

  it("leaves a share of the triangles that the mesh has when its turn comes, or so many", async () => {
    tool.set({ levels: 2, percent: 25 });
    // Asked for at once: by then there are more than the first twelve.
    await tool.commands.subdivide.execute();
    await tool.commands.simplify.execute();
    await w.settle();
    expect(triangles(box)).toBeLessThanOrEqual(48);
    expect(triangles(box)).toBeGreaterThan(24);
    expect(tool.getSnapshot().report).toMatchObject({ label: "Simplify", error: false, mesh: box.mesh });

    tool.set({ goal: "count", count: 20 });
    await tool.commands.simplify.execute();
    await w.settle();
    expect(triangles(box)).toBeLessThanOrEqual(20);
    expect(w.counts()).toEqual(allDone("Subdivide", "Simplify", "Simplify"));
  });

  it("has nothing to leave of a mesh without triangles", async () => {
    expect(tool.commands.simplify.canExecute()).toBe(true);
    await empty(box);
    expect(tool.commands.simplify.canExecute()).toBe(false);
  });

  it("leaves one triangle at least, and not more than there are", () => {
    const by = { goal: "percent", percent: 50, count: 500, preserveBoundary: true, levels: 1 } as const;
    expect(simplifyTarget(1000, by)).toBe(500);
    expect(simplifyTarget(7, { ...by, percent: 30 })).toBe(2);
    expect(simplifyTarget(0, by)).toBe(1);
    expect(simplifyTarget(1000, { ...by, goal: "count" })).toBe(500);

    tool.set({ percent: 250, count: 12.4 });
    expect(tool.getSnapshot()).toMatchObject({ percent: 100, count: 12 });
    tool.set({ percent: -5, count: -3 });
    expect(tool.getSnapshot()).toMatchObject({ percent: 1, count: 1 });
  });
});

describe("Isotropic remesh", () => {
  let tool: RemeshTool;
  let box: Item;
  beforeEach(async () => {
    tool = toolOf(RemeshTool);
    box = w.addCube("Box");
    await w.settle();
  });

  it("goes by the mean of the mesh's edges, unless a length is asked for that mesh", async () => {
    const other = w.addCube("Other");
    const repair = vi.spyOn(w.store, "repair").mockRejectedValue(new Error("no room"));
    const asked = () => (repair.mock.lastCall![1] as { targetEdgeLength: number }).targetEdgeLength;
    await tool.commands.remesh.execute();
    expect(asked()).toBe(Number(((8 * 2 + 4 * 2 * Math.SQRT2) / 12).toPrecision(3)));
    tool.set({ edge: { mesh: box.mesh, length: 0.5 }, iterations: 3, preserveCreases: false });
    await tool.commands.remesh.execute();
    expect(repair).toHaveBeenLastCalledWith(box.mesh, {
      op: "remeshSurface",
      targetEdgeLength: 0.5,
      iterations: 3,
      lockBoundaries: true,
      lockCreases: false,
      mode: "isotropic",
    });
    w.editor.select(other.mesh);
    expect(tool.edgeFor(other.mesh)).toBeNull();
    await tool.commands.remesh.execute();
    expect(asked()).toBeCloseTo(2.28, 1);
    // It is still there for the first.
    expect(tool.edgeFor(box.mesh)).toBe(0.5);
    await w.settle();
    w.editor.commands.remove.execute([box.mesh]);
    expect(tool.getSnapshot().edge).toBeNull();
  });

  it("makes triangles of about that size", async () => {
    tool.set({ edge: { mesh: box.mesh, length: 0.5 } });
    await tool.commands.remesh.execute();
    await w.settle();
    expect(triangles(box)).toBeGreaterThan(100);
    expect(tool.getSnapshot().report?.text).toContain(`12 → ${triangles(box).toLocaleString("en")} triangles`);
    expect(w.counts()).toEqual(allDone("Isotropic remesh"));
  });

  it("cannot go by a length that is none, nor on a mesh without triangles", async () => {
    tool.set({ edge: { mesh: box.mesh, length: 0 } });
    expect(tool.commands.remesh.canExecute()).toBe(false);
    tool.set({ edge: null });
    expect(tool.commands.remesh.canExecute()).toBe(true);
    await empty(box);
    expect(tool.commands.remesh.canExecute()).toBe(false);
  });
});

describe("Extrude", () => {
  let tool: ExtrudeTool;
  let box: Item;
  beforeEach(async () => {
    tool = toolOf(ExtrudeTool);
    box = w.addCube("Box");
    await w.settle();
  });
  /** Its two faces towards +z. */
  const selectTop = () => w.editor.document.setSelectedFaces(box.id, Uint32Array.of(2, 3));
  const volume = () => w.scene.measure(box.mesh);

  it("pulls the selected faces out", async () => {
    const { faces } = tool.commands;
    expect(faces.canExecute()).toBe(false);
    selectTop();
    expect(faces.canExecute()).toBe(true);
    tool.setFaces({ distance: 0 });
    expect(faces.canExecute()).toBe(false);
    tool.setFaces({ distance: 3 });
    await faces.execute();
    await w.settle();
    expect((await volume()).volume).toBeCloseTo(8 + 4 * 3, 5);
    expect(tool.getSnapshot().report).toMatchObject({
      label: "Extrude faces",
      text: "2 faces in 1 region by 3 mm, 8 wall triangles.",
      mesh: box.mesh,
    });
    expect(w.counts()).toEqual(allDone("Extrude faces"));
  });

  it("brings an open boundary down to a base", async () => {
    const { positions, indices } = cube(1, [9, 0, 0]);
    // Without its two faces towards -z.
    const tray = w.editor.document.addMesh(w.store, {
      name: "Tray",
      positions,
      indices: indices.slice(6),
      center: [9, 0, 0],
      radius: 2,
      volumeId: null,
      preset: null,
    });
    w.editor.select(tray.mesh);
    tool.setBase({ offset: 2 });
    await tool.commands.base.execute();
    await w.settle();
    expect((await w.scene.measure(tray.mesh)).volume).toBeCloseTo(4 * 4, 5);
    expect(tool.getSnapshot().report?.text).toMatch(/^1 loop to Z = -3 mm/);
    tool.setBase({ offset: -1 });
    expect(tool.getSnapshot().base.offset).toBe(0);
  });

  it("offers the faces of the result that cross each other, until the next one or until it is closed", async () => {
    const offered = () => tool.getSnapshot().crossing;
    const pushThrough = async () => {
      selectTop();
      tool.setFaces({ distance: -6 });
      await tool.commands.faces.execute();
      await w.settle();
    };
    w.editor.openTool("extrude");
    await pushThrough();
    const crossing = offered()!;
    expect(crossing.item).toBe(box);
    expect(crossing.faces.length).toBeGreaterThan(2);
    tool.selectCrossing();
    expect(w.editor.document.getSnapshot().selectedFaces[box.id]).toEqual(crossing.faces);
    expect(offered()).toBeNull();

    await undo();
    await pushThrough();
    expect(offered()).not.toBeNull();
    // This one fails: the box has no open boundary.
    await tool.commands.base.execute();
    expect(tool.getSnapshot().report?.error).toBe(true);
    expect(offered()).toBeNull();

    await undo();
    await pushThrough();
    w.editor.closeTool();
    expect(offered()).toBeNull();
  });
});

describe("Convex hull", () => {
  it("goes around the shift-clicked meshes, locked or not, and leaves them", async () => {
    const tool = toolOf(ConvexHullTool);
    const { hull } = tool.commands;
    expect(hull.canExecute()).toBe(false);
    const [a, b] = [w.addCube("A"), w.addCube("B", 1, [4, 0, 0])];
    await w.settle();
    expect(tool.sources).toEqual([a]);
    pickAll(a, b);
    expect(tool.sources).toEqual([a, b]);
    lock(a);
    await hull.execute();
    await w.settle();
    expect(names()).toEqual(["A", "B", "Hull of 2 meshes"]);
    expect(tool.getSnapshot().report).toEqual({
      label: "Convex hull",
      text: "Hull of 2 meshes: 8 vertices, 12 triangles from 16 points",
      error: false,
      mesh: null,
    });
    expect(w.counts()).toEqual(allDone("Convex hull"));
  });
});

describe("Hollow Mesh", () => {
  it("takes the inside out, and leaves a wall of 0.1 at least", async () => {
    const tool = toolOf(HollowTool);
    const box = w.addCube("Box", 5);
    await w.settle();
    tool.set({ wallMm: 1 });
    await tool.commands.hollow.execute();
    await w.settle();
    expect(triangles(box)).toBeGreaterThan(12);
    expect(tool.getSnapshot().report).toMatchObject({
      label: "Hollow Mesh",
      text: expect.stringMatching(/^12 -> \d+ tris · 1 cavity/),
      error: false,
      mesh: box.mesh,
    });
    expect(w.counts()).toEqual(allDone("Hollow Mesh"));
    tool.set({ wallMm: 0 });
    expect(tool.getSnapshot().wallMm).toBe(0.1);
  });
});

describe("Fill with Lattice", () => {
  let tool: LatticeTool;
  let box: Item;
  beforeEach(async () => {
    tool = toolOf(LatticeTool);
    box = w.addCube("Box");
    await w.settle();
  });
  const report = () => tool.getSnapshot().report;

  it("fills the mesh with walls, and shows them no more before that", async () => {
    const walls = await w.scene.latticePreview(box.mesh, { cellSize: 1, wallThickness: 0.2 });
    tool.set({ cell: 1, wall: 0.2, voxel: 0.1 });
    tool.setPreviewing(true);
    tool.show({ mesh: box.mesh, walls });
    await tool.commands.fill.execute();
    await w.settle();
    expect(triangles(box)).toBeGreaterThan(1000);
    expect(tool.getSnapshot()).toMatchObject({ isPreviewing: false, preview: null });
    expect(report()).toEqual({
      label: "Fill with Lattice",
      text: expect.stringMatching(/^Box: Gyroid lattice, [\d,]+ triangles; \d+% of the volume is solid/),
      error: false,
      mesh: box.mesh,
    });
    expect(w.counts()).toEqual(allDone("Fill with Lattice"));
  });

  it("goes by the size that the mesh has when its turn comes", async () => {
    const fill = vi.spyOn(w.scene, "latticeFill").mockRejectedValue(new Error("no room"));
    const placement = w.store.scene.placement(box.mesh);
    await w.editor.runner.run({ label: "Grow", changes: [box.mesh] }, async () => {
      w.store.setPlacement(box.mesh, { ...placement, scale: [6, 6, 6] });
    });
    // It is still on its way.
    await tool.commands.fill.execute();
    expect(fill.mock.lastCall![1]).toMatchObject({ cellSize: 2, wallThickness: 0.3, shellThickness: 0.3 });
  });

  it("says in a sentence why there can be none", async () => {
    tool.set({ cell: 1, wall: 0.5 });
    await tool.commands.fill.execute();
    expect(report()).toMatchObject({ text: "Walls can be at most a third of the cell size thick.", error: true });
    // Of the engine's words, only those that say what is wrong.
    const { positions, indices } = cube(1, [9, 0, 0]);
    const open = w.editor.document.addMesh(w.store, {
      name: "Open",
      positions,
      indices: indices.slice(3),
      center: [9, 0, 0],
      radius: 2,
      volumeId: null,
      preset: null,
    });
    await w.settle();
    w.editor.select(open.mesh);
    tool.set({ cell: null, wall: null });
    await tool.commands.fill.execute();
    expect(report()).toMatchObject({ error: true, mesh: open.mesh });
    expect(report()!.text).toMatch(/^[^:]*closed/);
    expect(w.counts()).toEqual(allDone());
  });

  it("shows walls only while it is asked to, and none in a mesh that is gone", async () => {
    const walls = await w.scene.latticePreview(box.mesh, { cellSize: 1, wallThickness: 0.2 });
    const shown = () => tool.getSnapshot().preview;
    tool.setPreviewing(true);
    tool.show({ mesh: box.mesh, walls });
    expect(shown()).toEqual({ mesh: box.mesh, walls });
    tool.setPreviewing(false);
    expect(shown()).toBeNull();
    tool.setPreviewing(true);
    tool.show({ mesh: box.mesh, walls });
    w.editor.commands.remove.execute([box.mesh]);
    expect(shown()).toBeNull();
  });
});
