// Free-form deformation (#193) in the viewport and by the panel's buttons,
// without a page: what a press takes hold of, what is set up on which mesh, and
// what the engine is asked for. The engine is in a real Worker. That a drag is
// one step, or none, is in `test/transactions/deform-drags.test.tsx`.
import type { MeshHandle, Vec3 } from "fast-mesh-wasm";
import type { EditorCommand, PointerPhase, PointerSample } from "fast-mesh-wasm/editor";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toolHint, toolViewport } from "../../src/editor-core";
import type { Item } from "../../src/editor-core/document/types";
import { DeformTool } from "../../src/features/sculpt/tools/deform-tool";
import { deformCommands } from "../../src/features/sculpt/ux/deform-commands";
import { drag, lookFromFront, tap } from "../helpers/pointer";
import { allDone, createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

const EYE: Vec3 = [0, 0, 10];
/** The vertices of the harness's cube on the side of the viewer: from below left, around. */
const [LEFT_BELOW, RIGHT_BELOW, RIGHT_ABOVE] = [4, 5, 6];
/** The control point of a cage of 3 x 3 x 3. */
const point = (i: number, j: number, k: number) => (i * 3 + j) * 3 + k;

let w: WorkerEditor;
let tool: DeformTool;
let box: Item;

beforeEach(async () => {
  w = await createWorkerEditor();
  lookFromFront(w.editor);
  tool = w.editor.toolbox.get(DeformTool)!;
  box = w.addCube("Box");
  w.editor.select(box.mesh);
  await w.settle();
});

afterEach(() => {
  vi.restoreAllMocks();
  w.dispose();
});

const near = (v: readonly number[]) => v.map((c) => expect.closeTo(c, 5));
const to = (phase: PointerPhase, at: Vec3, more?: Partial<PointerSample>) => drag(w.editor, phase, at, more);
const click = (at: Vec3) => tap(w.editor, EYE, at);
const rig = (mesh: MeshHandle = box.mesh) => tool.rigOf(mesh);
const offset = (k: number, lattice = rig().lattice!) => [...lattice.offsets.subarray(3 * k, 3 * k + 3)];
const report = () => tool.getSnapshot().report;
const toast = () => w.editor.view.getSnapshot().toast?.message ?? null;
const holds = () => w.editor.pointer.activeCapture !== null;
/** Until the engine has answered what it was asked before. */
const answered = () => w.scene.raycast(EYE, [0, 0, 1]).then(() => undefined);
const vertex = (k: number, mesh = box.mesh) => [...w.scene.views(mesh).positions().subarray(3 * k, 3 * k + 3)];
const domain = () => w.scene.deform;

async function buildCage(): Promise<void> {
  await tool.commands.buildLattice.execute();
  expect(rig().lattice).not.toBeNull();
}

/** Moves a mesh, undoable; the engine is asked at once. */
async function move(item: Item, translation: Vec3): Promise<void> {
  const transaction = w.editor.transactions.begin({ label: "Move" })!;
  w.store.setPlacement(item.mesh, { ...w.store.scene.placement(item.mesh), translation });
  void transaction.commit();
  await w.settle();
}

describe("the deform tool", () => {
  it.each(["ffdCage", "arapPin", "arapHandle", "kelvinletDrag", "xpbdPin"] as const)(
    "%s has the clicks and no gizmo",
    (id) => {
      w.editor.openTool("deform", null);
      const { toolbox } = w.editor;
      expect(toolViewport(toolbox)).toMatchObject({ takesClicks: false, hidesGizmo: false });
      w.editor.openTool("deform", id);
      expect(toolViewport(toolbox)).toMatchObject({
        takesClicks: true,
        hidesGizmo: true,
        gizmoKeysLeave: true,
        crosshair: false,
        blocksHandles: false,
      });
      expect(toolHint(toolbox, false)).toMatch(/ · Esc stops$/);
      toolbox.back();
      expect(toolbox.getSnapshot()).toEqual({ tool: "deform", subTool: null });
    },
  );

  it("takes hold of a copy that lies on its original, shown or hidden", async () => {
    const copy = w.editor.commands.duplicate.execute(box.mesh)!;
    await w.settle();
    expect(w.editor.selectedMesh).toBe(copy.mesh);
    w.editor.openTool("deform", "arapPin");
    click([0.9, 0.9, 1]);
    await vi.waitFor(() => expect(rig(copy.mesh).anchors).toHaveLength(1));
    w.store.setDisplay(box.mesh, { visible: false });
    click([0.9, -0.9, 1]);
    await vi.waitFor(() => expect(rig(copy.mesh).anchors).toHaveLength(2));
    expect(rig(box.mesh).anchors).toHaveLength(0);
  });

  it("says that the cage has to be built first", async () => {
    w.editor.openTool("deform", "ffdCage");
    expect(toolHint(w.editor.toolbox, false)).toContain("Build Lattice");
    await buildCage();
    expect(toolHint(w.editor.toolbox, false)).toContain("Drag");
    expect(toolHint(w.editor.toolbox, false)).not.toContain("Build Lattice");
  });

  it("keeps what it is set to while it is closed", () => {
    w.editor.openTool("deform", "arapPin");
    tool.setMethod("xpbd");
    tool.set("arap", { iterations: 40 });
    tool.set("protection", { pinBox: { on: true, min: [0, 0, 0], max: [1, 1, 1] } });
    w.editor.closeTool();
    w.editor.openTool("deform");
    expect(w.editor.toolbox.getSnapshot().subTool).toBe("arapPin");
    expect(tool.getSnapshot()).toMatchObject({
      method: "xpbd",
      arap: { iterations: 40, weights: "cotangent" },
      protection: { mask: true, pinBox: { on: true, max: [1, 1, 1] } },
    });
  });

  it("is opened by the palette on the method that was asked for", () => {
    for (const method of ["arap", "kelvinlet", "xpbd", "ffd"]) {
      w.editor.openTool("sculpt", null);
      deformCommands(w.editor).find((entry) => entry.id === `tool:deform-${method}`)!.run();
      expect([w.editor.toolbox.getSnapshot(), tool.getSnapshot().method]).toEqual([
        { tool: "deform", subTool: null },
        method,
      ]);
    }
  });

  it("needs a mesh", async () => {
    w.editor.commands.remove.execute([box.mesh]);
    await w.settle();
    expect(Object.values(tool.commands).filter((command) => command.canExecute())).toEqual([]);
    tool.addHandle();
    tool.pinBase();
    expect(tool.getSnapshot().rigs.size).toBe(0);
    for (const id of ["ffdCage", "arapHandle", "arapPin"] as const) {
      w.editor.openTool("deform", id);
      expect(to("down", [0, 0, 1])).toBe("pass");
      to("up", [0, 0, 1]);
      click([0, 0, 1]);
    }
    await answered();
    expect(w.counts().rows).toEqual(["Remove Mesh"]);
  });
});

describe("the cage", () => {
  beforeEach(async () => {
    await buildCage();
    w.editor.openTool("deform", "ffdCage");
  });

  it("has the ball under the pointer go with it, and the mesh once it is let go", async () => {
    expect(report()).toEqual({ label: "Build FFD Lattice", text: "3x3x3 bernstein", error: false, mesh: box.mesh });
    // Not in the middle of the ball: it goes as far as the pointer, and does not jump to it.
    expect(to("down", [1.02, 1, 1])).toBe("capture");
    expect(w.editor.scene.camera.navigationLocked).toBe(true);
    expect(w.editor.transactions.current).toMatchObject({ label: "FFD Drag" });
    to("move", [1.32, 1.2, 1]);
    expect(offset(point(2, 2, 2), tool.dragged.get()!.rig.lattice!)).toEqual(near([0.3, 0.2, 0]));
    to("move", [1.52, 1.3, 1]);
    // What is set up is that of before, until it is let go.
    expect(offset(point(2, 2, 2))).toEqual([0, 0, 0]);
    to("up", [1.52, 1.3, 1]);
    expect(tool.dragged.get()).toBeNull();
    expect(offset(point(2, 2, 2))).toEqual(near([0.5, 0.3, 0]));
    await w.settle();
    expect(vertex(RIGHT_ABOVE)).toEqual(near([1.5, 1.3, 1]));
    expect(w.counts()).toEqual(allDone("FFD Drag"));
    expect(report()).toMatchObject({ label: "FFD Drag", text: expect.stringMatching(/^moved /), error: false });
  });

  it("moves the mesh by the last drag only", async () => {
    for (const y of [1, 1.5]) {
      to("down", [1, y, 1]);
      to("up", [1, y + 0.5, 1]);
      await w.settle();
    }
    expect(offset(point(2, 2, 2))).toEqual(near([0, 1, 0]));
    expect(vertex(RIGHT_ABOVE)).toEqual(near([1, 2, 1]));
  });

  it("gives the ball in front, and leaves what is beside them to the camera", () => {
    expect(to("down", [0.5, 0.5, 1])).toBe("pass");
    to("up", [0.5, 0.5, 1]);
    // Three are behind each other here.
    expect(to("down", [0, 0, 1])).toBe("capture");
    expect(tool.cage.getSnapshot().point).toBe(point(1, 1, 2));
    w.editor.toolbox.back();
    expect(tool.dragged.get()).toBeNull();
    expect(tool.cage.getSnapshot().point).toBeNull();
    expect(w.editor.transactions.current).toBeNull();
  });

  it("shows which ball the pointer is over", () => {
    const over = (at: Vec3, more?: Partial<PointerSample>) => {
      expect(to("move", at, { buttons: 0, ...more })).toBe("pass");
      return tool.cage.getSnapshot().point;
    };
    expect(over([1, 0, 1])).toBe(point(2, 1, 2));
    expect(over([0.5, 0, 1])).toBeNull();
    expect(over([1, 0, 1])).toBe(point(2, 1, 2));
    // The camera turns.
    expect(over([1, 0, 1], { buttons: 1 })).toBeNull();
    over([1, 0, 1]);
    to("leave", [1, 0, 1]);
    expect(tool.cage.getSnapshot().point).toBeNull();
  });

  it("is where its mesh is, however that is turned", async () => {
    // A quarter turn, with which the mesh's x goes down.
    const transaction = w.editor.transactions.begin({ label: "Turn" })!;
    w.store.setPlacement(box.mesh, {
      ...w.store.scene.placement(box.mesh),
      rotation: [0, 1, 0, -1, 0, 0, 0, 0, 1],
      translation: [2, 0, 0],
    });
    void transaction.commit();
    await w.settle();
    expect(to("down", [1, 1, 1])).toBe("capture");
    to("up", [1, 1.4, 1]);
    await w.settle();
    expect(offset(point(0, 0, 2))).toEqual(near([-0.4, 0, 0]));
  });

  it("cannot be taken hold of while its mesh is hidden", () => {
    w.store.setDisplay(box.mesh, { visible: false });
    expect(to("down", [1, 1, 1])).toBe("pass");
  });
});

describe("a pull at the surface", () => {
  const press = async (at: Vec3) => {
    expect(to("down", at)).toBe("pass");
    await vi.waitFor(() => expect(holds()).toBe(true));
  };

  it("takes the point of the mesh that is nearest, as far as the pointer goes", async () => {
    const solve = vi.spyOn(domain(), "applyArap");
    tool.setMethod("arap");
    tool.toggleAnchor(box.mesh, LEFT_BELOW);
    tool.set("arap", { iterations: 3, weights: "uniform" });
    w.editor.openTool("deform", "arapHandle");
    await press([0.9, 0.8, 1]);
    expect(w.editor.scene.camera.navigationLocked).toBe(true);
    expect(w.editor.transactions.current).toMatchObject({ label: "ARAP Drag" });
    expect(tool.dragged.get()?.rig.handles).toEqual([{ vertex: RIGHT_ABOVE, target: [1, 1, 1] }]);
    to("move", [1.4, 1, 1]);
    expect(rig().handles).toEqual([]);
    to("up", [1.4, 1, 1]);
    const handles = [{ vertex: RIGHT_ABOVE, target: near([1.5, 1.2, 1]) }];
    expect(rig().handles).toEqual(handles);
    await w.settle();
    expect(solve.mock.calls).toEqual([
      [box.mesh, { anchors: [{ vertex: LEFT_BELOW }], handles, weights: "uniform", iterations: 3, protect: undefined }],
    ]);
    expect(vertex(RIGHT_ABOVE)).toEqual(near([1.5, 1.2, 1]));
    expect(w.counts()).toEqual(allDone("ARAP Drag"));
  });

  it("keeps the other handles, and none of a point twice", async () => {
    w.editor.openTool("deform", "arapHandle");
    for (const at of [[0.9, 0.9, 1], [0.9, -0.9, 1], [0.9, 0.9, 1]] as Vec3[]) {
      await press(at);
      to("up", at);
    }
    await w.settle();
    // Clicks: each point is held where it is, and nothing was solved.
    expect(rig().handles).toEqual([
      { vertex: RIGHT_BELOW, target: [1, -1, 1] },
      { vertex: RIGHT_ABOVE, target: [1, 1, 1] },
    ]);
    expect(w.counts()).toEqual(allDone());
  });

  it("deforms around the point with a Kelvinlet", async () => {
    const solve = vi.spyOn(domain(), "applyKelvinlet");
    tool.set("kelvinlet", { kind: "twist", epsilon: 0.7, symmetry: { x: true, y: false, z: false } });
    w.editor.openTool("deform", "kelvinletDrag");
    await press([0.5, 0.25, 1]);
    to("move", [0.6, 0.45, 1]);
    expect(tool.dragged.get()?.pull).toEqual({ from: near([0.5, 0.25, 1]), to: near([0.6, 0.45, 1]) });
    to("up", [0.6, 0.45, 1]);
    await w.settle();
    expect(solve.mock.calls).toEqual([
      [
        box.mesh,
        {
          center: near([0.5, 0.25, 1]),
          load: { kind: "twist", torque: near([0.2, 0.4, 0]) },
          epsilon: 0.7,
          nu: 0.35,
          scale: "bi",
          symmetry: { x: true, y: false, z: false },
          protect: undefined,
        },
      ],
    ]);
    expect(w.counts()).toEqual(allDone("Kelvinlet Drag"));
  });

  it("goes past what is in front of its mesh, and leaves a miss to the camera", async () => {
    w.addCube("In front", 0.5, [0.5, 0.5, 4]);
    await w.settle();
    w.editor.openTool("deform", "kelvinletDrag");
    to("down", [3, 3, 1]);
    await answered();
    expect(holds()).toBe(false);
    to("up", [3, 3, 1]);
    await press([0.5, 0.5, 1]);
    expect(tool.dragged.get()).toMatchObject({ mesh: box.mesh, pull: { from: near([0.5, 0.5, 1]) } });
    to("cancel", [0.5, 0.5, 1]);
    expect(tool.dragged.get()).toBeNull();
    expect(w.editor.transactions.current).toBeNull();
  });

  it("takes effect though it was let go of before the engine answered", async () => {
    w.editor.openTool("deform", "arapHandle");
    tool.toggleAnchor(box.mesh, LEFT_BELOW);
    to("down", [0.9, 0.9, 1]);
    to("move", [1, 0.9, 1]);
    to("up", [1.1, 0.9, 1]);
    await vi.waitFor(() => expect(rig().handles).toHaveLength(1));
    await w.settle();
    expect(rig().handles).toEqual([{ vertex: RIGHT_ABOVE, target: near([1.2, 1, 1]) }]);
    expect(w.counts()).toEqual(allDone("ARAP Drag"));
  });

  it("is nobody's when the tool is left before the engine answers", async () => {
    w.editor.openTool("deform", "arapHandle");
    to("down", [0.9, 0.9, 1]);
    w.editor.openTool("deform", "kelvinletDrag");
    await answered();
    expect(holds()).toBe(false);
    expect(rig().handles).toEqual([]);
    expect(w.editor.transactions.current).toBeNull();
  });
});

describe("the points that hold still", () => {
  it.each(["arapPin", "xpbdPin"] as const)("%s puts one where it is clicked, and takes it away again", async (id) => {
    w.editor.openTool("deform", id);
    expect(to("down", [0.9, 0.9, 1])).toBe("pass");
    to("up", [0.9, 0.9, 1]);
    click([0.9, 0.9, 1]);
    await vi.waitFor(() => expect(rig().anchors).toEqual([RIGHT_ABOVE]));
    click([-0.9, -0.9, 1]);
    await vi.waitFor(() => expect(rig().anchors).toEqual([RIGHT_ABOVE, LEFT_BELOW]));
    click([0.8, 0.9, 1]);
    await vi.waitFor(() => expect(rig().anchors).toEqual([LEFT_BELOW]));
    click([4, 4, 1]);
    await answered();
    expect(rig().anchors).toEqual([LEFT_BELOW]);
    expect(w.counts()).toEqual(allDone());
  });

  it("are the lowest fifth of the mesh, and none that was removed", async () => {
    // The harness's cube without the triangles of its left side, whose lower corners go with the bottom's.
    const pinned = () => [...rig().anchors].sort((a, b) => a - b);
    tool.pinBase();
    expect(pinned()).toEqual([0, 1, 4, 5]);
    expect(report()).toMatchObject({ label: "Pin Base", text: "4 vertices held still" });
    const { indices } = { indices: w.scene.views(box.mesh).indices() };
    const uses = (t: number, v: number) => [0, 1, 2].some((c) => indices[3 * t + c] === v);
    const around = Uint32Array.from([...Array(12).keys()].filter((t) => uses(t, 0)));
    w.editor.document.setSelectedFaces(box.id, around);
    const transaction = w.editor.transactions.begin({ label: "Delete" })!;
    void transaction.commit(Promise.resolve(w.scene.repair.deleteSelectedFaces(box.mesh, around)).then(() => {}));
    await w.settle();
    tool.pinBase();
    expect(pinned()).toEqual([1, 4, 5]);
    tool.addHandle();
    await tool.commands.applyArap.execute();
    expect(report()).toMatchObject({ label: "Apply ARAP", text: expect.stringMatching(/^moved /) });
  });

  it("are not those that are pulled: the last counts", async () => {
    tool.toggleAnchor(box.mesh, RIGHT_ABOVE);
    tool.set("arap", { handle: RIGHT_ABOVE, step: [0, 0.5, 0] });
    tool.addHandle();
    expect(rig()).toMatchObject({ anchors: [], handles: [{ vertex: RIGHT_ABOVE, target: [1, 1.5, 1] }] });
    tool.toggleAnchor(box.mesh, RIGHT_ABOVE);
    expect(rig()).toMatchObject({ anchors: [RIGHT_ABOVE], handles: [] });
    tool.set("arap", { handle: RIGHT_BELOW });
    tool.addHandle();
    tool.pinBase();
    expect(rig().handles).toEqual([]);
    // Its field goes to a point that is free.
    expect(rig().anchors).not.toContain(tool.getSnapshot().arap.handle);
  });
});

describe("what is set up on a mesh", () => {
  it("is there while that mesh is the one to work on, and goes with it", async () => {
    const other = w.addCube("Other", 1, [4, 0, 0]);
    await buildCage();
    tool.toggleAnchor(box.mesh, LEFT_BELOW);
    w.editor.select(other.mesh);
    await w.settle();
    w.editor.openTool("deform", "ffdCage");
    expect(to("down", [1, 1, 1])).toBe("pass");
    to("up", [1, 1, 1]);
    await tool.commands.applyFfd.execute();
    const why = "Build an FFD lattice before applying FFD.";
    expect(report()).toEqual({ label: "Apply FFD", text: why, error: true, mesh: other.mesh });
    expect(toast()).toBe("Apply FFD failed: Build an FFD lattice before applying FFD.");
    expect(rig(other.mesh)).toMatchObject({ lattice: null, anchors: [], handles: [] });
    // With none selected it works on the first.
    w.editor.select(null);
    expect(to("down", [1, 1, 1])).toBe("capture");
    to("cancel", [1, 1, 1]);
    w.editor.commands.remove.execute([box.mesh]);
    await w.settle();
    expect(tool.getSnapshot().rigs.size).toBe(0);
  });
});

describe("the panel's buttons", () => {
  const applied = async (command: EditorCommand<[], unknown>) => {
    await command.execute();
    await w.settle();
    expect(report()).toMatchObject({ label: command.label, text: expect.stringMatching(/^moved /), error: false });
    return w.counts().rows.at(-1);
  };

  it("apply each method with what is set, as one transaction", async () => {
    const { applyFfd, applyArap, applyKelvinlet, applyXpbd } = tool.commands;
    await buildCage();
    tool.set("ffd", { point: [2, 2, 2], step: [0.5, 0, 0], outsideMode: "ignore" });
    tool.moveControlPoint();
    expect(offset(point(2, 2, 2))).toEqual([0.5, 0, 0]);
    expect(report()).toMatchObject({ label: "Move Control Point", text: "(2, 2, 2) by [0.5, 0, 0]" });
    const ffd = vi.spyOn(domain(), "applyFfd");
    expect(await applied(applyFfd)).toBe("Apply FFD");
    expect(ffd.mock.calls[0][1]).toMatchObject({ lattice: rig().lattice, outsideMode: "ignore" });
    tool.resetLattice();
    expect(offset(point(2, 2, 2))).toEqual([0, 0, 0]);
    expect(report()?.label).toBe("Reset Lattice");

    tool.set("arap", { anchor: LEFT_BELOW, handle: RIGHT_ABOVE, step: [0, 0.5, 0] });
    tool.addAnchor();
    tool.addAnchor();
    tool.addHandle();
    expect(rig().anchors).toEqual([LEFT_BELOW]);
    expect(await applied(applyArap)).toBe("Apply ARAP");

    tool.centerKelvinlet();
    expect(tool.getSnapshot().kelvinlet.center[1]).toBeGreaterThan(0);
    const kelvinlet = vi.spyOn(domain(), "applyKelvinlet");
    tool.set("kelvinlet", { kind: "scale", magnitude: 0.1 });
    expect(await applied(applyKelvinlet)).toBe("Apply Kelvinlet");
    expect(kelvinlet.mock.calls[0][1]).toMatchObject({ load: { kind: "scale", magnitude: 0.1 } });

    const xpbd = vi.spyOn(domain(), "applyXpbd");
    tool.clearHandles();
    expect(await applied(applyXpbd)).toBe("Apply XPBD");
    expect(xpbd.mock.calls[0][1]).toMatchObject({
      substeps: 4,
      iterations: 4,
      damping: 0.02,
      gravity: [0, -0.25, 0],
      stretchCompliance: 0,
      bendCompliance: 0.02,
      selfCollision: true,
      collisionThickness: 0.02,
      pins: [{ vertex: LEFT_BELOW, target: expect.any(Array) }],
      handles: [],
    });
    expect(w.counts()).toEqual(allDone("Apply FFD", "Apply ARAP", "Apply Kelvinlet", "Apply XPBD"));
  });

  it("move a control point that the cage has", async () => {
    tool.set("ffd", { dims: [2, 2, 2], point: [1, 2, 1], step: [0, 0.25, 0] });
    tool.moveControlPoint();
    expect(report()).toMatchObject({ text: "Build an FFD lattice first.", error: true });
    await buildCage();
    tool.moveControlPoint();
    expect(report()?.text).toBe("(1, 1, 1) by [0, 0.25, 0]");
  });

  it("say why it did not work", async () => {
    tool.set("arap", { handle: 99 });
    tool.addHandle();
    const why = { text: "Vertex 99 is out of range.", error: true };
    expect(report()).toEqual({ label: "Add Handle", ...why, mesh: box.mesh });
    vi.spyOn(domain(), "applyKelvinlet").mockRejectedValue(new Error("no room"));
    await tool.commands.applyKelvinlet.execute();
    expect(report()).toMatchObject({ label: "Apply Kelvinlet", text: "no room", error: true });
    expect(w.counts()).toEqual(allDone());
  });
});

describe("what is protected", () => {
  const solve = async (how: () => Promise<unknown>) => {
    const spy = vi.spyOn(domain(), "applyKelvinlet");
    await how();
    await w.settle();
    const protect = spy.mock.calls[0][1].protect;
    spy.mockRestore();
    return protect === undefined
      ? null
      : { vertices: Array.from(protect.vertices), weights: Array.from(protect.weights!) };
  };
  const byButton = () => tool.commands.applyKelvinlet.execute();
  const byDrag = async () => {
    w.editor.openTool("deform", "kelvinletDrag");
    to("down", [0.5, 0.25, 1]);
    await vi.waitFor(() => expect(holds()).toBe(true));
    to("up", [0.6, 0.25, 1]);
  };

  it.each([
    ["a button", byButton],
    ["a drag", byDrag],
  ])("stays where it is, for %s", async (_, how) => {
    expect(await solve(how)).toBeNull();
    w.editor.document.setSculptMask({ mesh: box.mesh, vertices: Uint32Array.of(1, 7), slots: 8 });
    expect(await solve(how)).toEqual({ vertices: [1, 7], weights: [0, 0] });
    tool.set("protection", { pinBox: { on: true, min: [-5, -5, -5], max: [5, -0.5, 5] } });
    expect(await solve(how)).toEqual({ vertices: [0, 1, 4, 5, 7], weights: [0, 0, 0, 0, 0] });
    tool.set("protection", { mask: false });
    expect(await solve(how)).toEqual({ vertices: [0, 1, 4, 5], weights: [0, 0, 0, 0] });
  });
});

it("follows a mesh that was moved", async () => {
  await move(box, [2, 0, 0]);
  await buildCage();
  w.editor.openTool("deform", "ffdCage");
  expect(to("down", [3, 1, 1])).toBe("capture");
  to("up", [3, 1.5, 1]);
  await w.settle();
  expect(offset(point(2, 2, 2))).toEqual(near([0, 0.5, 0]));
});
