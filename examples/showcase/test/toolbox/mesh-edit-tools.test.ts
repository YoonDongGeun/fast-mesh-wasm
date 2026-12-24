// The two tools that cut a mesh, without a page: what a click and a drag do, on
// which mesh, and what is left when the mesh or the tool goes. The engine is in
// a real Worker.
import type { MeshHandle, RayHit, Vec3 } from "fast-mesh-wasm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toolHint, toolViewport } from "../../src/editor-core";
import type { Item } from "../../src/editor-core/document/types";
import { PlaneCutTool } from "../../src/features/mesh-edit/tools/plane-cut-tool";
import { SegmentCutTool } from "../../src/features/mesh-edit/tools/segment-cut-tool";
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

/** Moves a mesh, as one edit. */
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

  it("cuts along the plane as one edit, and starts over", async () => {
    const box = w.addCube("Box");
    await w.settle();
    w.editor.openTool("segmentCut");
    await tool.line.cut("split");
    expect(w.counts()).toEqual(allDone());

    click(0.5, -0.5);
    click(0.5, 0.5);
    await vi.waitFor(() => expect(tool.line.getSnapshot().plane).not.toBeNull());
    // What it is called is read when the cut is made, not when it was asked for.
    w.editor.commands.scene.rename.execute("Crate", box.mesh);
    await tool.line.cut("split");
    await w.settle();
    expect(w.counts()).toEqual(allDone("Rename Mesh", "2-Point Split"));
    expect(w.editor.document.getSnapshot().items.map((i) => i.name)).toEqual(["Crate", "Crate (Part B)"]);
    expect(tool.getSnapshot().report).toEqual({
      text: expect.stringMatching(/^Split into 2 meshes \(\d+ \+ \d+ tris · "Crate \(Part B\)"\)$/),
      error: false,
    });
    expect(toast()).toBe(`${tool.getSnapshot().report!.text} (Ctrl+Z to undo)`);
    expect(points()).toEqual([]);

    click(0.2, -0.5);
    click(0.2, 0.5);
    await vi.waitFor(() => expect(tool.line.getSnapshot().plane).not.toBeNull());
    vi.spyOn(w.scene.boolean!, "cut").mockRejectedValueOnce(new Error("no room"));
    await tool.line.cut("keepA");
    await w.settle();
    expect(tool.getSnapshot().report).toEqual({ text: "Cut failed: no room", error: true });
    expect(points()).toHaveLength(2);
    w.editor.closeTool();
    w.editor.openTool("segmentCut");
    expect(tool.getSnapshot().report).toBeNull();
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

    await tool.seeds.split();
    await w.settle();
    expect(w.counts()).toEqual(allDone("Segment Split (2 parts)"));
    expect(w.editor.document.getSnapshot().items.map((i) => i.name)).toEqual([
      "Box",
      "Box — Segment 1",
      "Box — Segment 2",
    ]);
    expect(tool.getSnapshot().report?.text).toBe("Split into 2 segments (Box — Segment 1, Box — Segment 2)");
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
    await tool.seeds.split();
    await w.settle();
    expect(tool.getSnapshot().report).toEqual({ text: expect.stringMatching(/^Segment split failed: /), error: true });
    expect(w.editor.document.getSnapshot().items).toHaveLength(1);
    await vi.waitFor(() => expect(triangles()).toBe(12));
    await tool.seeds.split();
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
    w.editor.commands.scene.rename.execute("Crate", box.mesh);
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
    w.editor.commands.scene.remove.execute([box.mesh]);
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
  const numbers = () => w.editor.commands.modeling.state.getSnapshot();
  const pointer = (phase: "down" | "move" | "up", x: number, y: number, buttons?: number) =>
    point(w.editor, phase, EYE, [x, y, 0], buttons);

  it("shows the plane of the panel's numbers through the mesh, while it is open", async () => {
    expect(pose()).toBeNull();
    w.editor.openTool("planeCut");
    expect(pose()).toMatchObject({ centre: [0, 0, 0], normal: [0, 1, 0] });
    w.editor.commands.modeling.patch({ cutAxis: "x", cutOffset: 0.5 });
    expect(pose()).toMatchObject({ centre: [0.5, 0, 0], normal: [1, 0, 0] });
    await moveTo(box, [3, 2, 1]);
    expect(pose()!.centre).toEqual([0.5, 2, 1]);
    w.editor.closeTool();
    expect(pose()).toBeNull();
    w.editor.openTool("planeCut");
    w.editor.commands.scene.remove.execute([box.mesh]);
    await w.settle();
    expect(pose()).toBeNull();
  });

  it("lies as the cut will, also for a normal that is none", () => {
    w.editor.openTool("planeCut");
    w.editor.commands.modeling.patch({ cutAxis: "custom", cutCustomNormal: [0, 0, 0] });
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
    expect(numbers().cutOffset).toBe(0.75);
    expect(pose()!.centre).toEqual([0, 0.75, 0]);
    expect(pointer("up", 0, 0.754)).toBe("consume");
    expect(grip()).toBe("none");
    expect(w.editor.scene.camera.navigationLocked).toBe(false);
    pointer("move", 0, 0.2);
    expect(numbers().cutOffset).toBe(0.75);
  });

  it("can be taken anywhere on the plane, and is let go when the tool is left", () => {
    w.editor.openTool("planeCut");
    w.editor.commands.modeling.patch({ cutAxis: "z" });
    // Its side is 2.4 times the radius of the mesh: about 2.08 to each side.
    expect(pointer("down", 2.2, 0)).toBe("pass");
    pointer("up", 2.2, 0);
    expect(pointer("down", 1.9, -1.9)).toBe("capture");
    w.editor.closeTool();
    expect(grip()).toBe("none");
    expect(w.editor.scene.camera.navigationLocked).toBe(false);
    expect(pointer("move", 1, 1, 1)).toBe("pass");
  });
});
