// The mesh edit tools that take the pointer, without a page: what a click and a
// drag do, on which mesh, and what is left when the mesh or the tool goes. The
// engine is in a real Worker.
import type { RayHit, Vec3 } from "fast-mesh-wasm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toolHint, toolViewport } from "../../src/editor-core";
import type { Item } from "../../src/editor-core/document/types";
import { addTool } from "../../src/app/ux/feature-tools";
import { liveVertices, trianglesOf } from "../../src/engine/ops/live-triangles";
import { DrainTool } from "../../src/features/mesh-edit/tools/drain-tool";
import { PlaneCutTool } from "../../src/features/mesh-edit/tools/plane-cut-tool";
import { SegmentCutTool } from "../../src/features/mesh-edit/tools/segment-cut-tool";
import { StampTool } from "../../src/features/mesh-edit/tools/stamp-tool";
import { textCommands } from "../../src/features/mesh-edit/ux/text-commands";
import { createTestEditor } from "../helpers/editor-harness";
import { lookFromFront, point, tap } from "../helpers/pointer";
import { allDone, createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

let w: WorkerEditor;
const EYE: Vec3 = [0, 0, 10];

beforeEach(async () => {
  w = await createWorkerEditor();
  lookFromFront(w.editor);
});

afterEach(() => {
  vi.restoreAllMocks();
  w.dispose();
});

const click = (x: number, y: number, z = 1) => tap(w.editor, EYE, [x, y, z]);
const near = (p: Readonly<Vec3>) => p.map((v) => expect.closeTo(v, 4));
const toast = () => w.editor.view.getSnapshot().toast?.message;

/** Moves a mesh, as one transaction. */
async function moveTo(item: Item, translation: Vec3): Promise<void> {
  await w.editor.runner.run({ label: "Move" }, async () => {
    const placement = w.store.scene.placement(item.mesh);
    w.store.setPlacement(item.mesh, { ...placement, translation });
  });
  await w.settle();
}

describe("Segment & Cut", () => {
  let tool: SegmentCutTool;
  beforeEach(() => {
    tool = w.editor.toolbox.get(SegmentCutTool)!;
  });
  const on = () => w.editor.toolbox.getSnapshot().subTool;
  const points = () => tool.line.getSnapshot().points;
  const seeds = () => tool.seeds.getSnapshot().seeds;
  const parts = () => tool.seeds.getSnapshot().parts;

  it("picks from the start, once there is a mesh to pick on", async () => {
    w.editor.openTool("segmentCut");
    expect(on()).toBeNull();
    expect(click(0, 0)).toBe(false);

    const [box, other] = [w.addCube("Box"), w.addCube("Other", 1, [9, 0, 0])];
    expect(on()).toBe("line");
    expect(tool.getSnapshot().mesh).toBe(box.mesh);
    w.editor.select(other.mesh);
    expect(tool.getSnapshot().mesh).toBe(other.mesh);
    expect(toolViewport(w.editor.toolbox)).toMatchObject({ takesClicks: true, hidesGizmo: true, crosshair: true });
  });

  it("takes two points for a plane along the view; a third begins another", async () => {
    w.addCube("Box");
    await w.settle();
    w.editor.openTool("segmentCut");
    expect(click(0.5, -0.5)).toBe(true);
    await vi.waitFor(() => expect(points()).toEqual([near([0.5, -0.5, 1])]));
    expect(tool.line.getSnapshot().plane).toBeNull();
    click(0.5, 0.5);
    await vi.waitFor(() => expect(points()).toHaveLength(2));
    expect(tool.line.getSnapshot().plane).toMatchObject({ origin: near([0.5, 0, 1]), normal: near([-1, 0, 0]) });
    click(0, 0);
    await vi.waitFor(() => expect(points()).toEqual([near([0, 0, 1])]));
    expect(tool.line.getSnapshot().plane).toBeNull();
  });

  it("takes a point beside the mesh at the depth of its middle, wherever the mesh is", async () => {
    // Its positions are around (0, 0, -4), and it has been moved on from there.
    const box = w.addCube("Box", 1, [0, 0, -4]);
    await w.settle();
    await moveTo(box, [0, 0, -2]);
    w.editor.openTool("segmentCut");
    tap(w.editor, EYE, [6, 0, -6]);
    await vi.waitFor(() => expect(points()).toEqual([near([6, 0, -6])]));
  });

  it("lands the points in the order of the clicks", async () => {
    const box = w.addCube("Box");
    await w.settle();
    w.editor.openTool("segmentCut");
    const hit = (at: Vec3): RayHit => ({ mesh: box.mesh, triangle: 0, point: at, distance: 9, barycentric: [1, 0, 0] });
    let answerFirst!: (hit: RayHit) => void;
    vi.spyOn(w.scene, "raycast")
      .mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)))
      .mockResolvedValueOnce(hit([0, 1, 1]));
    click(0, 0);
    click(0, 1);
    await w.settle();
    expect(points()).toEqual([]);
    answerFirst(hit([0, 0, 1]));
    await vi.waitFor(() => expect(points()).toEqual([[0, 0, 1], [0, 1, 1]]));
  });

  it("forgets a click whose answer comes after the tool was left", async () => {
    w.addCube("Box");
    await w.settle();
    w.editor.openTool("segmentCut");
    click(0, 0);
    w.editor.toolbox.back();
    await w.settle();
    expect(points()).toEqual([]);
  });

  it("says why a click could not be answered, unless its mesh is gone", async () => {
    w.addCube("Box");
    await w.settle();
    w.editor.openTool("segmentCut");
    const raycast = vi.spyOn(w.scene, "raycast");
    raycast.mockRejectedValueOnce(Object.assign(new Error("no such mesh"), { code: "UNKNOWN_MESH" }));
    click(0, 0);
    await w.settle();
    expect(toast()).toBeUndefined();
    raycast.mockRejectedValueOnce(new Error("out of memory"));
    click(0, 0);
    await vi.waitFor(() => expect(toast()).toBe("Segment & Cut failed: out of memory"));
  });

  it("cuts along the plane as one transaction, and starts over", async () => {
    const box = w.addCube("Box");
    await w.settle();
    w.editor.openTool("segmentCut");
    const { cut } = tool.line.commands;
    const report = () => tool.line.getSnapshot().report;
    const draw = async (x: number) => {
      click(x, -0.5);
      click(x, 0.5);
      await vi.waitFor(() => expect(tool.line.getSnapshot().plane).not.toBeNull());
    };
    expect(cut.canExecute("split")).toBe(false);
    await cut.execute("split");
    expect(w.counts()).toEqual(allDone());

    await draw(0.5);
    expect(cut.canExecute("split")).toBe(true);
    w.editor.commands.rename.execute("Crate", box.mesh);
    await cut.execute("split");
    await w.settle();
    expect(w.counts()).toEqual(allDone("Rename Mesh", "2-Point Split"));
    expect(w.editor.document.getSnapshot().items.map((i) => i.name)).toEqual(["Crate", "Crate (Part B)"]);
    expect(report()).toEqual({
      label: "2-Point Split",
      text: expect.stringMatching(/^Split into 2 meshes \(\d+ \+ \d+ tris · "Crate \(Part B\)"\)$/),
      error: false,
      mesh: box.mesh,
    });
    expect(toast()).toBe(`${report()!.text} (Ctrl+Z to undo)`);
    expect(points()).toEqual([]);

    // Refused while something is dragged: how the last one went still stands.
    await draw(0.2);
    const before = report();
    const drag = w.editor.transactions.begin({ label: "Drag" });
    await cut.execute("keepA");
    expect(report()).toBe(before);
    drag!.cancel();
    await w.settle();

    vi.spyOn(w.scene.boolean!, "cut").mockRejectedValueOnce(new Error("no room"));
    await cut.execute("keepA");
    await w.settle();
    expect(report()).toMatchObject({ label: "2-Point Cut (Keep A)", text: "no room", error: true });
    expect(points()).toHaveLength(2);
    w.editor.closeTool();
    w.editor.openTool("segmentCut");
    expect(report()).toBeNull();
  });

  it("puts seeds on its own mesh only, in that mesh's coordinates", async () => {
    const box = w.addCube("Box", 1, [0, 0, -4]);
    const screen = w.addCube("Screen", 0.5, [0, 0, 4]);
    await w.settle();
    w.editor.select(box.mesh);
    w.editor.openTool("segmentCut", "seeds");
    await moveTo(box, [0.5, 0, 0]);
    click(0, 0, -3); // On the mesh in front.
    click(3, 0, -3); // On nothing.
    click(1.3, 0.9, -3);
    await vi.waitFor(() => expect(seeds()).toHaveLength(1));
    const [seed] = seeds();
    expect(seed.point).toEqual(near([0.8, 0.9, 1]));
    const corner = [...w.scene.views(box.mesh).positions().subarray(3 * seed.vertexIndex, 3 * seed.vertexIndex + 3)];
    expect(corner).toEqual([1, 1, 1]);

    w.store.setDisplay(screen.mesh, { visible: false });
    click(0, 0, -3);
    await vi.waitFor(() => expect(seeds()).toHaveLength(2));
  });

  const triangles = () => parts()!.counts.reduce((a, b) => a + b);

  /** Two seeds on the front face, and the parts they make. */
  async function seedTwice(): Promise<void> {
    click(-0.5, 0);
    click(0.5, 0.1);
    await vi.waitFor(() => expect(parts()?.seeds).toHaveLength(2));
  }

  it("works out the parts of two seeds and more, and splits by them", async () => {
    w.addCube("Box");
    await w.settle();
    w.editor.openTool("segmentCut", "seeds");
    expect(tool.getSnapshot().mode).toBe("seeds");
    await seedTwice();
    expect(triangles()).toBe(12);

    tool.seeds.change({ algorithm: "geodesic", keepOriginal: true });
    await vi.waitFor(() => expect(parts()?.algorithm).toBe("geodesic"));
    tool.seeds.selectFaces(seeds()[1].id);
    const [box] = w.editor.document.getSnapshot().items;
    expect(w.editor.document.getSnapshot().selectedFaces[box.id]).toHaveLength(parts()!.counts[1]);
    expect(toast()).toBe(`Selected ${parts()!.counts[1]} faces from Segment 2`);

    await tool.seeds.commands.split.execute();
    await w.settle();
    expect(w.counts()).toEqual(allDone("Segment Split (2 parts)"));
    expect(w.editor.document.getSnapshot().items.map((i) => i.name)).toEqual([
      "Box",
      "Box — Segment 1",
      "Box — Segment 2",
    ]);
    expect(tool.seeds.getSnapshot().report).toMatchObject({
      label: "Segment Split (2 parts)",
      text: "Split into 2 segments (Box — Segment 1, Box — Segment 2)",
      error: false,
    });
    expect(toast()).toBe("Split into 2 segments (Ctrl+Z to undo)");
    expect(seeds()).toEqual([]);
    expect(parts()).toBeNull();
  });

  it("takes seeds back, one or all", async () => {
    w.addCube("Box");
    await w.settle();
    w.editor.openTool("segmentCut", "seeds");
    await seedTwice();
    const [first, second] = seeds();
    tool.seeds.removeSeed(first.id);
    expect(seeds()).toEqual([second]);
    expect(parts()).toBeNull();
    click(-0.5, 0);
    await vi.waitFor(() => expect(parts()?.seeds).toHaveLength(2));
    tool.seeds.undoSeed();
    expect(seeds()).toEqual([second]);
    tool.seeds.clear();
    expect(seeds()).toEqual([]);
  });

  it("does not split by the parts of a shape the mesh no longer has", async () => {
    const box = w.addCube("Box");
    await w.settle();
    await w.editor.runner.run({ label: "Subdivide" }, () => w.store.repair(box.mesh, { op: "subdivide", levels: 1 }));
    await w.settle();
    w.editor.openTool("segmentCut", "seeds");
    await seedTwice();
    expect(triangles()).toBe(48);

    w.editor.undo();
    await tool.seeds.commands.split.execute();
    await w.settle();
    expect(tool.seeds.getSnapshot().report).toMatchObject({ label: "Segment Split (2 parts)", error: true });
    expect(w.editor.document.getSnapshot().items).toHaveLength(1);
    await vi.waitFor(() => expect(triangles()).toBe(12));
    await tool.seeds.commands.split.execute();
    await w.settle();
    expect(w.editor.document.getSnapshot().items).toHaveLength(2);
  });

  it("starts over on another mesh, and only then resumes a pause", async () => {
    const [box, other] = [w.addCube("Box"), w.addCube("Other", 1, [9, 0, 0])];
    await w.settle();
    w.editor.select(box.mesh);
    w.editor.openTool("segmentCut", "seeds");
    await seedTwice();
    w.editor.toolbox.back();
    w.editor.commands.rename.execute("Crate", box.mesh);
    await w.settle();
    expect(on()).toBeNull();
    expect(tool.getSnapshot().mode).toBe("seeds");
    expect(seeds()).toHaveLength(2);

    w.editor.select(other.mesh);
    expect(on()).toBe("seeds");
    expect(seeds()).toEqual([]);
    expect(parts()).toBeNull();
  });

  it("keeps its marks when it is closed, but not those on a mesh that is removed", async () => {
    const [box] = [w.addCube("Box"), w.addCube("Other", 1, [9, 0, 0])];
    await w.settle();
    w.editor.select(box.mesh);
    w.editor.openTool("segmentCut");
    click(0, 0);
    await vi.waitFor(() => expect(points()).toHaveLength(1));
    w.editor.closeTool();
    expect(points()).toHaveLength(1);
    w.editor.commands.remove.execute([box.mesh]);
    await w.settle();
    expect(points()).toEqual([]);
    expect(tool.getSnapshot().mesh).toBeNull();
  });

  it("says what the next click does", async () => {
    w.addCube("Box");
    await w.settle();
    const hint = () => toolHint(w.editor.toolbox, false);
    w.editor.openTool("segmentCut");
    expect(hint()).toBe("2-Point Cut: click Point A on or beside the mesh · drag to orbit · Esc pauses");
    click(0, -0.5);
    await vi.waitFor(() => expect(hint()).toContain("click Point B to preview slicing plane"));
    click(0, 0.5);
    await vi.waitFor(() => expect(hint()).toContain("2-Point Cut ready"));
    w.editor.openTool("segmentCut", "seeds");
    expect(hint()).toBe("Smart Segment: click 2 more seed points on the mesh surface · Esc pauses");
    click(-0.5, 0);
    await vi.waitFor(() => expect(hint()).toBe("Smart Segment: click 1 more seed point on the mesh surface · Esc pauses"));
    click(0.5, 0);
    await vi.waitFor(() => expect(hint()).toContain("Smart Segment (2 seeds)"));
    w.editor.toolbox.back();
    expect(hint()).toBeNull();
  });
});

describe("Plane Cut", () => {
  let tool: PlaneCutTool;
  let box: Item;
  beforeEach(async () => {
    tool = w.editor.toolbox.get(PlaneCutTool)!;
    box = w.addCube("Box");
    await w.settle();
  });
  const pose = () => tool.getSnapshot().pose;
  const grip = () => tool.getSnapshot().grip;
  const pointer = (phase: "down" | "move" | "up", x: number, y: number, buttons?: number) =>
    point(w.editor, phase, EYE, [x, y, 0], buttons);

  it("shows the plane of its numbers through the mesh, while it is open", async () => {
    tool.set({ offset: 0 });
    expect(pose()).toBeNull();
    w.editor.openTool("planeCut");
    expect(pose()).toMatchObject({ centre: [0, 0, 0], normal: [0, 1, 0] });
    tool.set({ axis: "x", offset: 0.5 });
    expect(pose()).toMatchObject({ centre: [0.5, 0, 0], normal: [1, 0, 0] });
    await moveTo(box, [3, 2, 1]);
    expect(pose()!.centre).toEqual([0.5, 2, 1]);
    w.editor.closeTool();
    expect(pose()).toBeNull();
    w.editor.openTool("planeCut");
    w.editor.commands.remove.execute([box.mesh]);
    await w.settle();
    expect(pose()).toBeNull();
  });

  it("lies as the cut will, also for a normal that is none", () => {
    w.editor.openTool("planeCut");
    tool.set({ axis: "custom", customNormal: [0, 0, 0] });
    expect(pose()!.normal).toEqual([1, 0, 0]);
  });

  it("moves the plane along its normal by its ball", () => {
    w.editor.openTool("planeCut");
    expect(pointer("move", 0, 0)).toBe("pass");
    expect(grip()).toBe("over");
    expect(pointer("move", 0, 3)).toBe("pass");
    expect(grip()).toBe("none");

    expect(pointer("down", 0, 3)).toBe("pass");
    pointer("up", 0, 3);
    expect(pointer("down", 0, 0)).toBe("capture");
    expect(grip()).toBe("held");
    expect(w.editor.scene.camera.navigationLocked).toBe(true);
    expect(pointer("move", 0, 0.754, 1)).toBe("consume");
    expect(tool.getSnapshot().offset).toBe(0.75);
    expect(pose()!.centre).toEqual([0, 0.75, 0]);
    expect(pointer("up", 0, 0.754)).toBe("consume");
    expect(grip()).toBe("none");
    expect(w.editor.scene.camera.navigationLocked).toBe(false);
    pointer("move", 0, 0.2);
    expect(tool.getSnapshot().offset).toBe(0.75);
  });

  it("can be taken anywhere on the plane, and is let go when the tool is left", () => {
    w.editor.openTool("planeCut");
    tool.set({ axis: "z" });
    // Its side is 2.4 times the radius of the mesh: about 2.08 to each side.
    expect(pointer("down", 2.2, 0)).toBe("pass");
    pointer("up", 2.2, 0);
    expect(pointer("down", 1.9, -1.9)).toBe("capture");
    w.editor.closeTool();
    expect(grip()).toBe("none");
    expect(w.editor.scene.camera.navigationLocked).toBe(false);
    expect(pointer("move", 1, 1, 1)).toBe("pass");
  });

  it("cuts the mesh where the plane is, as one step, and says what is left", async () => {
    const triangles = () => trianglesOf(w.scene, box.mesh);
    /** Where its vertices are along x. */
    const xs = () => {
      const views = w.scene.views(box.mesh);
      const positions = views.positions();
      return [...new Set([...liveVertices(views.indices())].map((v) => positions[3 * v]))].sort((a, b) => a - b);
    };
    w.editor.openTool("planeCut");
    tool.set({ axis: "x", offset: 0.5, cap: false });
    const cut = await tool.commands.cut.execute();
    await w.settle();
    expect(xs()).toEqual([0.5, 1]);
    expect(cut).toMatchObject({ keptTriangles: triangles(), capTriangles: 0 });
    expect(tool.getSnapshot().report).toEqual({
      label: "Plane cut",
      text: `Kept ${triangles()} tris (removed ${cut!.removedTriangles}, cap 0)`,
      error: false,
      mesh: box.mesh,
    });
    expect(w.counts()).toEqual(allDone("Plane cut"));
    w.editor.undo();
    await w.settle();
    expect(xs()).toEqual([-1, 1]);

    tool.set({ keepSide: "-", cap: true });
    expect(await tool.commands.cut.execute()).toMatchObject({ capTriangles: expect.toSatisfy((n: number) => n > 0) });
    await w.settle();
    expect(xs()).toEqual([-1, 0.5]);
  });

  it("leaves the mesh as it is when the plane is beside it, and says so", async () => {
    tool.set({ offset: 500 });
    expect(await tool.commands.cut.execute()).toBeUndefined();
    await w.settle();
    expect(trianglesOf(w.scene, box.mesh)).toBe(12);
    expect(w.counts()).toEqual(allDone());
    expect(tool.getSnapshot().report).toEqual({
      label: "Plane cut",
      text: expect.stringContaining("plane does not cut the mesh"),
      error: true,
      mesh: box.mesh,
    });
  });
});

describe("Drain Hole and Surface Stamp", () => {
  let drain: DrainTool;
  let stamp: StampTool;
  beforeEach(() => {
    drain = w.editor.toolbox.get(DrainTool)!;
    stamp = w.editor.toolbox.get(StampTool)!;
  });
  const open = () => w.editor.toolbox.getSnapshot();
  const names = () => w.editor.document.getSnapshot().items.map((i) => i.name);
  const triangles = (item: Item) => trianglesOf(w.scene, item.mesh);
  const hover = (x: number, y: number, z = 1, buttons = 0) => point(w.editor, "move", EYE, [x, y, z], buttons);
  /** What the engine was asked for. */
  const punched = () => vi.spyOn(w.scene.boolean!, "punchDrainHole");
  const stamped = () => vi.spyOn(w.scene.boolean!, "placeMesh");

  it.each([
    ["drain", "drainHole", "Click mesh surface to punch drain hole · Esc disarms"],
    ["stamp", "placeStamp", "Click mesh surface to align and place stamp · Esc disarms"],
  ] as const)("%s takes clicks only once it is asked to: a click changes a mesh at once", (tool, subTool, hint) => {
    w.addCube("Box");
    w.editor.openTool(tool);
    expect(open()).toEqual({ tool, subTool: null });
    expect(click(0, 0)).toBe(false);

    w.editor.openTool(tool, subTool as never);
    expect(toolViewport(w.editor.toolbox)).toEqual({
      takesClicks: true,
      hidesGizmo: true,
      crosshair: true,
      keepsSelection: false,
      blocksHandles: false,
      gizmoKeysLeave: true,
    });
    expect(toolHint(w.editor.toolbox, false)).toBe(hint);
    w.editor.closeTool();
    w.editor.openTool(tool);
    expect(open()).toEqual({ tool, subTool: null });
  });

  it("punches where a surface is clicked, past locked and hidden meshes", async () => {
    const [box, lid, ghost] = [w.addCube("Box", 2), w.addCube("Lid", 0.5, [0, 0, 4]), w.addCube("Ghost", 0.5, [0, 0, 6])];
    await w.settle();
    w.editor.document.setMeshLocked(lid.mesh, true);
    w.store.setDisplay(ghost.mesh, { visible: false });
    drain.set({ diameter: 1, depth: 1, generatePlug: true });
    w.editor.openTool("drain", "drainHole");
    const punch = punched();
    expect(click(0.4, 0.3, 2)).toBe(true);
    await vi.waitFor(() => expect(punch).toHaveBeenCalled());
    await w.settle();
    expect(w.counts()).toEqual(allDone("Drain Hole"));
    expect(punch.mock.calls).toEqual([
      [
        box.mesh,
        expect.objectContaining({ surfacePoint: near([0.4, 0.3, 2]), surfaceNormal: near([0, 0, 1]), diameter: 1, depth: 1 }),
      ],
    ]);
    expect([triangles(lid), triangles(ghost)]).toEqual([12, 12]);
    expect(names()).toEqual(["Box", "Lid", "Ghost", "Box plug"]);
    expect(drain.getSnapshot().report).toEqual({
      label: "Drain Hole",
      text: `12 -> ${triangles(box)} tris (1 hole · 1 plug adopted)`,
      error: false,
      mesh: box.mesh,
    });
    // Beside it there is nothing to punch.
    click(5, 0);
    await w.settle();
    expect(punch).toHaveBeenCalledOnce();
  });

  it("punches the middle of the top, and says why it could not", async () => {
    expect(drain.commands.punch.canExecute()).toBe(false);
    w.addCube("Box", 2, [1, 0, 0]);
    await w.settle();
    w.editor.openTool("drain");
    drain.set({ through: true });
    const punch = punched();
    await drain.commands.punch.execute();
    await w.settle();
    expect(w.counts()).toEqual(allDone("Drain Hole"));
    const [, options] = punch.mock.calls[0];
    expect(options).toMatchObject({ surfacePoint: near([1, 0, 2]), surfaceNormal: near([0, 0, 1]) });
    expect(options).not.toHaveProperty("depth");

    punch.mockRejectedValueOnce(new Error("no room"));
    await drain.commands.punch.execute();
    expect(drain.getSnapshot().report).toMatchObject({ text: "no room", error: true });
    expect(toast()).toBe("Drain Hole failed: no room");
    w.editor.closeTool();
    w.editor.openTool("drain");
    expect(drain.getSnapshot().report).toBeNull();
  });

  it("goes in as the surface faces once the mesh is where it will be", async () => {
    const box = w.addCube("Box", 2);
    await w.settle();
    w.editor.openTool("drain", "drainHole");
    const punch = punched();
    let land!: () => void;
    const turn = w.editor.transactions.begin({ label: "Turn" })!;
    // A quarter turn about y: what was its left side is in front.
    const placement = w.store.scene.placement(box.mesh);
    w.store.setPlacement(box.mesh, { ...placement, rotation: [0, 0, 1, 0, 1, 0, -1, 0, 0] });
    void turn.commit(new Promise<void>((resolve) => (land = resolve)));
    click(0.4, 0.3, 2);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(punch).not.toHaveBeenCalled();
    land();
    await w.settle();
    expect(punch.mock.calls[0]?.[1]).toMatchObject({
      surfacePoint: near([0.4, 0.3, 2]),
      surfaceNormal: near([0, 0, 1]),
    });
    expect(w.counts()).toEqual(allDone("Turn", "Drain Hole"));
  });

  it("says why a click could not be answered, unless its mesh is gone", async () => {
    w.addCube("Box");
    await w.settle();
    w.editor.openTool("drain", "drainHole");
    const raycast = vi.spyOn(w.scene, "raycast");
    raycast.mockRejectedValueOnce(Object.assign(new Error("no such mesh"), { code: "UNKNOWN_MESH" }));
    click(0, 0);
    await w.settle();
    expect(toast()).toBeUndefined();
    raycast.mockRejectedValueOnce(new Error("out of memory"));
    click(0, 0);
    await vi.waitFor(() => expect(toast()).toBe("Drain Hole failed: out of memory"));
  });

  it("keeps the hole's numbers in range, and its depth while it goes through the wall", () => {
    drain.set({ diameter: 0, depth: 0.05, outerChamfer: -1, taperDeg: 60 });
    expect(drain.getSnapshot()).toMatchObject({ diameter: 0.2, depth: 0.2, outerChamfer: 0, taperDeg: 45 });
    drain.set({ depth: 3, through: true });
    drain.set({ through: false });
    expect(drain.getSnapshot()).toMatchObject({ depth: 3, through: false });
  });

  it("shows under the pointer where it would go, and tells only who draws it", async () => {
    const box = w.addCube("Box");
    await w.settle();
    w.editor.openTool("drain", "drainHole");
    const { spot } = drain.hole;
    const [drawn, told] = [vi.fn(), vi.fn()];
    spot.subscribe(drawn);
    for (const store of [drain, drain.hole, w.editor.toolbox]) {
      store.subscribe(told);
    }
    expect(hover(0.2, 0.1)).toBe("pass");
    await vi.waitFor(() =>
      expect(spot.get()).toEqual({ mesh: box.mesh, point: near([0.2, 0.1, 1]), normal: near([0, 0, 1]) }),
    );
    hover(5, 0);
    await vi.waitFor(() => expect(spot.get()).toBeNull());
    hover(0.2, 0.1);
    await vi.waitFor(() => expect(spot.get()).not.toBeNull());
    // Pressed, it turns the camera.
    hover(0.3, 0.1, 1, 1);
    expect(spot.get()).toBeNull();

    // An answer that comes after the pointer left is nobody's.
    hover(0.2, 0.1);
    point(w.editor, "leave", EYE, [0, 0, 0]);
    await w.settle();
    expect(spot.get()).toBeNull();
    expect(told).not.toHaveBeenCalled();
    expect(drawn).toHaveBeenCalledTimes(4);

    hover(0.2, 0.1);
    await vi.waitFor(() => expect(spot.get()).not.toBeNull());
    w.editor.commands.remove.execute([box.mesh]);
    expect(spot.get()).toBeNull();
    w.addCube("Other");
    await w.settle();
    hover(0.2, 0.1);
    await vi.waitFor(() => expect(spot.get()).not.toBeNull());
    w.editor.toolbox.back();
    expect(spot.get()).toBeNull();
  });

  it("asks about the pointer one question at a time, and then for where it is by then", async () => {
    const box = w.addCube("Box");
    await w.settle();
    w.editor.openTool("stamp", "placeStamp");
    const answers: { land(hit: RayHit): void; fail(err: Error): void }[] = [];
    const raycast = vi
      .spyOn(w.scene, "raycast")
      .mockImplementation(() => new Promise((land, fail) => answers.push({ land, fail })));
    const front = (x: number): RayHit => ({ mesh: box.mesh, triangle: 2, point: [x, 0, 1], distance: 9, barycentric: [1, 0, 0] });
    for (const x of [0.1, 0.2, 0.3]) {
      hover(x, 0);
    }
    expect(raycast).toHaveBeenCalledOnce();
    answers[0].land(front(0.1));
    await vi.waitFor(() => expect(raycast).toHaveBeenCalledTimes(2));
    expect(stamp.place.spot.get()?.point).toEqual([0.1, 0, 1]);
    expect(raycast.mock.calls[1][1][0]).toBeCloseTo(0.3 / Math.hypot(0.3, 9), 6);
    answers[1].land(front(0.3));
    await vi.waitFor(() => expect(stamp.place.spot.get()?.point).toEqual([0.3, 0, 1]));
    expect(raycast).toHaveBeenCalledTimes(2);

    // What fails shows nothing, and the next move asks again.
    hover(0.4, 0);
    answers[2].fail(new Error("no such mesh"));
    await vi.waitFor(() => expect(stamp.place.spot.get()).toBeNull());
    hover(0.5, 0);
    expect(raycast).toHaveBeenCalledTimes(4);
    expect(toast()).toBeUndefined();
  });

  it("stamps with a mesh of the scene, which it looks past and forgets when it is removed", async () => {
    const [box, knob] = [w.addCube("Box", 2), w.addCube("Knob", 0.5, [0, 0, 4])];
    await w.settle();
    stamp.set({ stampSource: "sceneMesh", mode: "keepSeparate" });
    w.editor.openTool("stamp", "placeStamp");
    click(0, 0, 4.5);
    const why = "Select a stamp source mesh other than the target.";
    await vi.waitFor(() => expect(toast()).toBe(`Surface Stamp failed: ${why}`));
    expect(stamp.getSnapshot().report).toEqual({ label: "Surface Stamp", text: why, error: true, mesh: box.mesh });
    // There is nothing to stamp without a click.
    expect(stamp.commands.stamp.canExecute()).toBe(false);

    stamp.takeMesh(knob.mesh);
    expect(stamp.getSnapshot()).toMatchObject({ stampSource: "sceneMesh", stampMesh: knob.mesh });
    const place = stamped();
    click(0, 0, 4.5);
    await vi.waitFor(() => expect(place).toHaveBeenCalled());
    expect(place).toHaveBeenCalledWith(box.mesh, knob.mesh, expect.objectContaining({ hitPoint: near([0, 0, 2]) }));
    await w.settle();
    expect(w.counts()).toEqual(allDone("Surface Stamp"));
    expect(names()).toEqual(["Box", "Knob", "Box stamp"]);

    w.editor.closeTool();
    w.editor.commands.remove.execute([knob.mesh]);
    expect(stamp.getSnapshot().stampMesh).toBeNull();
    stamp.takeMesh(null);
    expect(stamp.getSnapshot()).toMatchObject({ stampSource: "peg", stampMesh: null });
  });

  it("stands a stamp upright if it is not to follow the surface", async () => {
    w.addCube("Box", 2);
    await w.settle();
    stamp.set({ alignToNormal: false, uniformScale: 0, twistDeg: 90 });
    expect(stamp.getSnapshot().uniformScale).toBe(0.05);
    w.editor.openTool("stamp", "placeStamp");
    const place = stamped();
    tap(w.editor, [10, 0.5, 0], [2, 0.5, 0]);
    await w.settle();
    expect(place.mock.calls[0]?.[2]).toMatchObject({
      hitPoint: near([2, 0.5, 0]),
      hitNormal: [0, 0, 1],
      twistAngleRad: expect.closeTo(Math.PI / 2, 6),
      uniformScale: 0.05,
    });
  });

  it("puts the Text dialog's text on a surface", () => {
    stamp.setText({ text: "No. 7" });
    w.editor.openTool("text");
    stamp.placeText("engraveSubtract");
    expect(open()).toEqual({ tool: "stamp", subTool: "placeStamp" });
    expect(stamp.getSnapshot()).toMatchObject({
      stampSource: "text",
      text: { text: "No. 7", size: 5 },
      mode: "engraveSubtract",
      conformToSurface: true,
    });
  });

  it("is ready to put text on a surface from the palette, once its code is here", () => {
    const h = createTestEditor({ tools: [] });
    const emboss = textCommands(h.editor).find((c) => c.id === "tool:text-emboss")!;
    emboss.run();
    expect(h.editor.toolbox.getSnapshot()).toEqual({ tool: "stamp", subTool: null });
    addTool(h.editor, StampTool);
    expect(h.editor.toolbox.getSnapshot()).toEqual({ tool: "stamp", subTool: "placeStamp" });
    expect(h.editor.toolbox.get(StampTool)!.getSnapshot()).toMatchObject({ stampSource: "text", mode: "embedUnion" });
    expect(h.editor.view.getSnapshot()).toMatchObject({ activeTab: "print", rightVisible: true });
    h.dispose();
  });
});
