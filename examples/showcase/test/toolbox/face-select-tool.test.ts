// The ways of picking faces with the pointer (#233), without a page: what each
// takes, how that joins what was selected, and what is left when it is called
// off. The engine is in a real Worker.
import type { MeshHandle, Vec3 } from "fast-mesh-wasm";
import type { PointerPhase, PointerSample } from "fast-mesh-wasm/editor";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toolHint, toolViewport } from "../../src/editor-core";
import type { Item } from "../../src/editor-core/document/types";
import { countLiveTriangles } from "../../src/engine/ops/live-triangles";
import { FaceSelectTool } from "../../src/features/select/tools/face-select-tool";
import { drag, lookFromFront, tap } from "../helpers/pointer";
import { allDone, createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

const EYE: Vec3 = [0, 0, 10];
/** The triangles of the harness's cube on the side of the viewer: this one below its diagonal, that one above it. */
const [BELOW, ABOVE] = [2, 3];
const FRONT = [BELOW, ABOVE];

let w: WorkerEditor;
let tool: FaceSelectTool;
let box: Item;

beforeEach(async () => {
  w = await createWorkerEditor();
  lookFromFront(w.editor);
  tool = w.editor.toolbox.get(FaceSelectTool)!;
  box = w.addCube("Box");
  w.editor.select(box.mesh);
  await w.settle();
});

afterEach(() => {
  vi.restoreAllMocks();
  w.dispose();
});

const selected = (item: Item = box) => [...(w.editor.document.getSnapshot().selectedFaces[item.id] ?? [])];
const select = (faces: readonly number[], item: Item = box) =>
  w.editor.document.setSelectedFaces(item.id, Uint32Array.from(faces));
const picked = (faces: readonly number[], item?: Item) => vi.waitFor(() => expect(selected(item)).toEqual(faces));
const to = (phase: PointerPhase, x: number, y: number, more?: Partial<PointerSample>) =>
  drag(w.editor, phase, [x, y, 1], more);
const click = (x: number, y: number) => tap(w.editor, EYE, [x, y, 1]);
/** Presses at the first point, goes through the others, and lets go at the last. */
const stroke = (...points: readonly (readonly [number, number])[]) => {
  const [first, ...others] = points;
  expect(to("down", ...first)).toBe("capture");
  for (const point of others) {
    to("move", ...point);
  }
  to("up", ...points[points.length - 1]);
};
const outline = () => tool.marquee.get();
/** Until the engine has answered what it was asked. */
const answered = () => w.settle();

/** Holds what the engine answers to `name`, until it is let go of here. */
function holdBack(name: "selectFacesScreen" | "selectFacesInSphere" | "selectByCreaseAngle"): () => void {
  const repair = w.scene.repair as unknown as Record<string, (...args: unknown[]) => unknown>;
  const real = repair[name].bind(repair);
  let letGo!: () => void;
  const held = new Promise<void>((resolve) => (letGo = resolve));
  const spy = vi.spyOn(repair, name).mockImplementation(async (...args) => {
    await held;
    return real(...args);
  });
  return () => {
    spy.mockRestore();
    letGo();
  };
}

describe("the box and the lasso", () => {
  it("select what the box encloses, on the side that is seen", async () => {
    w.editor.openTool("faceSelect", "box");
    expect(to("down", -1.2, -1.2)).toBe("capture");
    expect(w.editor.scene.camera.navigationLocked).toBe(true);
    expect(outline()).toMatchObject({ kind: "box" });
    to("move", 1.2, 1.2);
    // Its corners on the view, whichever way it was dragged.
    const at = (x: number, y: number) => [expect.closeTo(200 + x, 6), expect.closeTo(200 - y, 6)];
    const far = (200 * 1.2) / (9 * Math.tan(Math.PI / 8));
    expect(outline()?.points).toEqual([at(-far, -far), at(far, -far), at(far, far), at(-far, far)]);
    to("up", 1.2, 1.2);
    expect(outline()).toBeNull();
    expect(w.editor.scene.camera.navigationLocked).toBe(false);
    await picked(FRONT);
  });

  it("take in what is behind and turned away when they are told to", async () => {
    w.editor.openTool("faceSelect", "box");
    tool.set({ visibleOnly: false, backfaceCull: false });
    stroke([-1.5, -1.5], [1.5, 1.5]);
    await vi.waitFor(() => expect(selected()).toHaveLength(12));
  });

  it("take what is around a click", async () => {
    w.editor.openTool("faceSelect", "box");
    stroke([0.5, -0.5]);
    await picked([BELOW]);
    w.editor.openTool("faceSelect", "lasso");
    stroke([-0.5, 0.5]);
    await picked([ABOVE]);
  });

  it("select what the lasso goes around", async () => {
    w.editor.openTool("faceSelect", "lasso");
    to("down", 0.9, -0.1);
    to("move", 0.901, -0.1);
    expect(outline()).toMatchObject({ kind: "lasso", points: { length: 1 } });
    to("move", 0.9, -0.8);
    to("move", 0.3, -0.8);
    expect(outline()?.points).toHaveLength(3);
    to("up", 0.3, -0.8);
    await picked([BELOW]);
  });

  it("go to the selected mesh, or the first one that shows", async () => {
    const other = w.addCube("Other");
    await w.settle();
    w.editor.openTool("faceSelect", "box");
    w.editor.select(other.mesh);
    stroke([-1.2, -1.2], [1.2, 1.2]);
    await picked(FRONT, other);
    expect(selected()).toEqual([]);

    w.editor.select(null);
    w.store.setDisplay(box.mesh, { visible: false });
    select([], other);
    stroke([-1.2, -1.2], [1.2, 1.2]);
    await picked(FRONT, other);
  });

  it("join what is selected as the mode says", async () => {
    w.editor.openTool("faceSelect", "box");
    for (const [combineMode, faces] of [
      ["add", [0, ABOVE]],
      ["subtract", [0]],
      ["replace", [ABOVE]],
      ["intersect", [ABOVE]],
      ["subtract", []],
    ] as const) {
      if (combineMode === "add") {
        select([0]);
      }
      tool.set({ combineMode });
      stroke([-0.5, 0.5]);
      await picked(faces);
    }
  });

  it("select nothing when they are called off", async () => {
    select([0]);
    w.editor.openTool("faceSelect", "box");
    to("down", -1.2, -1.2);
    to("move", 1.2, 1.2);
    w.editor.pointer.cancelActiveCapture("multitouch");
    expect(outline()).toBeNull();
    to("down", -1.2, -1.2);
    w.editor.toolbox.back();
    expect(outline()).toBeNull();
    expect(w.editor.scene.camera.navigationLocked).toBe(false);
    to("up", 1.2, 1.2);
    await answered();
    expect(selected()).toEqual([0]);
  });

  it("drop the answer that comes after the tool was left, or its mesh", async () => {
    const other = w.addCube("Other", 1, [9, 0, 0]);
    await w.settle();
    let letGo = holdBack("selectFacesScreen");
    w.editor.openTool("faceSelect", "box");
    stroke([-1.2, -1.2], [1.2, 1.2]);
    w.editor.toolbox.back();
    letGo();
    await answered();
    expect(selected()).toEqual([]);

    letGo = holdBack("selectFacesScreen");
    w.editor.openTool("faceSelect", "box");
    stroke([-1.2, -1.2], [1.2, 1.2]);
    await w.editor.commands.remove.execute([box.mesh]);
    letGo();
    await answered();
    expect(w.editor.document.getSnapshot().selectedFaces).toEqual({});
    expect(w.editor.view.getSnapshot().toast).toBeNull();
    expect(w.editor.document.getSnapshot().items).toEqual([other]);
  });
});

describe("the brush", () => {
  beforeEach(() => {
    w.editor.openTool("faceSelect", "brush");
    tool.brush.setRadius(0.1);
  });

  it("selects the faces it passes over", async () => {
    expect(to("down", 0.5, -0.5)).toBe("capture");
    await picked([BELOW]);
    to("move", -0.5, 0.5);
    await picked(FRONT);
    to("up", -0.5, 0.5);
  });

  it("paints where it was let go of, too", async () => {
    const letGo = holdBack("selectFacesInSphere");
    stroke([0.5, -0.5], [0, 0.9], [-0.5, 0.5]);
    letGo();
    await picked(FRONT);
  });

  it("joins what was selected before it as a whole, not dab by dab", async () => {
    select([0, ABOVE]);
    tool.set({ combineMode: "replace" });
    to("down", 0.5, -0.5);
    await picked([BELOW]);
    to("move", -0.5, 0.5);
    await picked(FRONT);
    to("up", -0.5, 0.5);

    select([0, ABOVE]);
    tool.set({ combineMode: "intersect" });
    to("down", 0.5, -0.5);
    await picked([]);
    to("move", -0.5, 0.5);
    await picked([ABOVE]);
    to("up", -0.5, 0.5);

    select([0, ABOVE]);
    tool.set({ combineMode: "subtract" });
    stroke([-0.5, 0.5]);
    await picked([0]);
  });

  it("goes over every mesh in its way, and selects it", async () => {
    const other = w.addCube("Other", 1, [2.5, 0, 0]);
    await w.settle();
    to("down", 0.5, -0.5);
    await picked([BELOW]);
    to("move", 2.5 + 0.5, -0.5);
    await picked([BELOW], other);
    to("up", 3, -0.5);
    expect(selected()).toEqual([BELOW]);
    expect(w.editor.selectedMesh).toBe(other.mesh);
  });

  it("leaves what was selected as it was when it is called off", async () => {
    // A second finger: the first was the start of a pinch.
    select([0]);
    to("down", 0.5, -0.5);
    await picked([BELOW]);
    const letGo = holdBack("selectFacesInSphere");
    to("move", -0.5, 0.5);
    w.editor.pointer.cancelActiveCapture("multitouch");
    expect(selected()).toEqual([0]);
    letGo();
    await answered();
    expect(selected()).toEqual([0]);
  });
});

describe("the crease angle and the shell", () => {
  it("select from the face that is clicked, and leave dragging to the camera", async () => {
    const other = w.addCube("Other", 1, [4, 0, 0]);
    await w.settle();
    w.editor.openTool("faceSelect", "crease");
    expect(to("down", 0, 0)).toBe("pass");
    to("up", 0, 0);
    expect(click(0, 0)).toBe(true);
    await picked(FRONT);
    tool.crease.setAngle(120);
    click(0, 0);
    await vi.waitFor(() => expect(selected()).toHaveLength(12));

    w.editor.openTool("faceSelect", "shell");
    click(4, 0);
    await vi.waitFor(() => expect(selected(other)).toHaveLength(12));
    expect(w.editor.selectedMesh).toBe(other.mesh);
  });

  it("look past hidden meshes, and past the backs of faces if they are told to", async () => {
    const front = w.addCube("In front", 1, [0, 0, 5]);
    await w.settle();
    w.store.setDisplay(front.mesh, { visible: false });
    w.editor.openTool("faceSelect", "crease");
    click(0, 0);
    await picked(FRONT);

    // From within the cube, its far side shows only its back.
    const inside = vi.spyOn(w.scene, "raycast");
    tap(w.editor, [0, 0, 0], [0, 0, -1]);
    await vi.waitFor(() => expect(inside).toHaveBeenCalled());
    await answered();
    expect(selected()).toEqual(FRONT);
    tool.set({ backfaceCull: false });
    tap(w.editor, [0, 0, 0], [0, 0, -1]);
    await picked([0, 1]);
  });

  it("drop the answer that comes after the tool was left", async () => {
    const letGo = holdBack("selectByCreaseAngle");
    w.editor.openTool("faceSelect", "crease");
    click(0, 0);
    await vi.waitFor(() => expect(w.scene.repair.selectByCreaseAngle).toHaveBeenCalled());
    w.editor.toolbox.back();
    letGo();
    await answered();
    expect(selected()).toEqual([]);
  });

  it("say why a click could not be answered", async () => {
    vi.spyOn(w.scene.repair, "selectConnectedShell").mockRejectedValue(new Error("out of memory"));
    w.editor.openTool("faceSelect", "shell");
    click(0, 0);
    await vi.waitFor(() =>
      expect(w.editor.view.getSnapshot().toast?.message).toBe("Face Selection failed: out of memory"),
    );
  });
});

describe("all of them", () => {
  it("leave the camera its own: the other buttons, Alt, and a second finger", () => {
    for (const way of ["box", "lasso", "brush"] as const) {
      w.editor.openTool("faceSelect", way);
      expect(to("down", 0, 0, { button: 2 })).toBe("pass");
      expect(to("down", 0, 0, { altKey: true })).toBe("pass");
      expect(to("down", 0, 0, { isExtraFinger: true, pointerType: "touch" })).toBe("pass");
      expect(outline()).toBeNull();
    }
  });

  it("take the viewport as they are on, and say what to do", () => {
    const { toolbox } = w.editor;
    for (const way of ["lasso", "box", "brush", "crease", "shell"] as const) {
      w.editor.openTool("faceSelect", way);
      expect(toolViewport(toolbox)).toMatchObject({
        takesClicks: true,
        hidesGizmo: true,
        crosshair: true,
        gizmoKeysLeave: true,
      });
      expect(toolHint(toolbox, false)).toMatch(/ · Esc stops$/);
    }
    w.editor.showGizmo("rotate", "key");
    expect(toolbox.getSnapshot()).toEqual({ tool: "faceSelect", subTool: null });
    expect(toolViewport(toolbox).takesClicks).toBe(false);
    // The way last used is on again when the panel is opened.
    w.editor.openTool("faceSelect", "box");
    w.editor.closeTool();
    w.editor.openTool("faceSelect");
    expect(toolbox.getSnapshot().subTool).toBe("box");
  });

  it("do nothing without a mesh", () => {
    const none: MeshHandle | null = null;
    w.editor.document.removeMesh(w.store, box);
    w.editor.select(none);
    w.editor.openTool("faceSelect", "box");
    expect(to("down", 0, 0)).toBe("pass");
  });
});

/** The names and the live triangles of the meshes. */
const meshes = () =>
  w.editor.document
    .getSnapshot()
    .items.map(({ name, mesh }) => [name, countLiveTriangles(w.scene.views(mesh).indices())]);
const report = () => tool.getSnapshot().report;

describe("what is made of the selected faces", () => {
  it("is a mesh of their own: copied, or moved out", async () => {
    const { extract, detach } = tool.commands;
    expect(extract.canExecute()).toBe(false);
    select(FRONT);
    await extract.execute();
    await w.settle();
    expect(meshes()).toEqual([["Box", 12], ["Box (Extract)", 2]]);
    expect(selected()).toEqual(FRONT);
    expect(report()).toMatchObject({ text: '2 faces as "Box (Extract)"', error: false, mesh: box.mesh });

    const moved = await detach.execute();
    await w.settle();
    expect(moved).toMatchObject({ item: { name: "Box (Detached)" }, triangles: 2 });
    expect(meshes()).toEqual([["Box", 10], ["Box (Extract)", 2], ["Box (Detached)", 2]]);
    expect(selected()).toEqual([]);
    expect(report()?.text).toBe('2 faces as "Box (Detached)"');
    expect(w.counts()).toEqual(allDone("Extract Selected Faces", "Detach Selected Faces"));
  });

  it("is nothing, or a block of them, and the hole they leave can be filled", async () => {
    const { delete: remove, extrude, fillHoles } = tool.commands;
    select(FRONT);
    expect(await remove.execute()).toEqual({ triangles: 2, vertices: 0 });
    await w.settle();
    expect(meshes()).toEqual([["Box", 10]]);
    expect(report()?.text).toBe("2 faces");
    await fillHoles.execute();
    await w.settle();
    expect(meshes()).toEqual([["Box", 12]]);
    expect(report()?.text).toBe("1 hole filled");

    select([0, 1]);
    // By a step that suits the size of the mesh.
    expect(await extrude.execute()).toEqual({ triangles: 2, distance: 0.25 });
    await w.settle();
    expect(meshes()).toEqual([["Box", 20]]);
    expect(selected()).toEqual([]);
    expect(report()?.text).toBe("2 faces by 0.25 mm");
    expect(w.counts()).toEqual(allDone("Delete Selected Faces", "Fill Holes", "Extrude Selected Faces"));
  });

  it("fails when they are no longer there", async () => {
    select([400]);
    await tool.commands.delete.execute();
    await w.settle();
    expect(report()).toMatchObject({ text: "The selected faces are no longer there.", error: true });
    expect(meshes()).toEqual([["Box", 12]]);
    expect(w.counts()).toEqual(allDone());
  });
});

describe("which faces are selected", () => {
  it("changes by what is next to them, and leaves nothing to undo", async () => {
    const { invert, grow, shrink, fillSelection, smooth, expand } = tool.commands;
    expect([grow, shrink, fillSelection, smooth, expand].map((command) => command.canExecute())).toEqual(
      Array(5).fill(false),
    );
    await invert.execute();
    expect(selected()).toHaveLength(12);
    select(FRONT);
    await invert.execute();
    expect(selected()).toHaveLength(10);
    expect(report()).toMatchObject({ label: "Invert", text: "10 faces selected", error: false, mesh: box.mesh });
    await fillSelection.execute();
    expect(selected()).toHaveLength(12);

    select([BELOW]);
    await grow.execute();
    const grown = selected().length;
    expect(grown).toBeGreaterThan(1);
    expect(report()?.text).toBe(`${grown} faces selected`);
    await shrink.execute();
    expect(selected().length).toBeLessThan(grown);
    select([BELOW]);
    await expand.execute();
    expect(selected()).toHaveLength(12);

    // Its neighbours decide about the one that is missing.
    select([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const smoothing = vi.spyOn(w.scene.repair, "smoothSelectionBoundary");
    expect(await smooth.execute(2)).toHaveLength(12);
    expect(smoothing.mock.lastCall?.[2]).toBe(2);
    await smooth.execute();
    expect(smoothing.mock.lastCall?.[2]).toBe(1);
    expect(w.counts()).toEqual(allDone());
  });

  it("is what a search finds, joined as faces picked by hand are", async () => {
    const { islands, match } = tool.commands;
    tool.set({ criterion: "overhang", combineMode: "add" });
    tool.setCriteria({ buildAxis: "-z" });
    select([0]);
    await match.execute();
    expect(selected()).toEqual([0, ...FRONT]);
    expect(report()).toMatchObject({ label: "Overhangs", text: "2 faces found, 3 selected" });
    tool.set({ combineMode: "subtract", islandMaxFaces: 12 });
    // The whole cube is one piece of twelve triangles.
    await islands.execute();
    expect(selected()).toEqual([]);
    expect(report()).toMatchObject({ label: "Small islands", text: "12 faces found, 0 selected" });

    tool.set({ criterion: "contact" });
    await match.execute();
    expect(report()).toMatchObject({ label: "Touching other meshes", error: true });
  });

  it("can be the mask of the sculpting tools, and come from it", async () => {
    const { toMask, fromMask } = tool.commands;
    expect([toMask.canExecute(), fromMask.canExecute()]).toEqual([false, false]);
    select(FRONT);
    await toMask.execute();
    expect(w.editor.document.getSnapshot().sculptMask).toMatchObject({
      mesh: box.mesh,
      vertices: Uint32Array.of(4, 5, 6, 7),
      slots: 8,
    });
    expect(report()?.text).toBe("4 vertices masked, of 2 faces");
    tool.clear();
    expect(selected()).toEqual([]);
    expect(report()).toBeNull();
    await fromMask.execute();
    expect(selected()).toEqual(FRONT);
    expect(report()?.text).toBe("2 faces found, 2 selected");
    // The mask of another mesh is none for this one.
    w.editor.select(w.addCube("Other", 1, [9, 0, 0]).mesh);
    expect(fromMask.canExecute()).toBe(false);
  });
});
